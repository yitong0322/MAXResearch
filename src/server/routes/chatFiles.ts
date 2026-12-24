// Files sent with a message of the chat: pictures, and documents whose words go along with the message. Kept with
// the paper the chat is in, at <dataDir>/sources/<workspaceId>/chat/<fileId><ext>, beside <fileId>.json (what it is)
// and, for a document, <fileId>.txt (its words, read once): deleting the paper for good deletes them with its files
// (StorageAdapter.deleteWorkspace). They go nowhere but to the model the chat answers with.
// POST   /api/workspaces/:id/chat-files           multipart "file" → 201 { attachment } | 400 too big | 404 | 415
// GET    /api/workspaces/:id/chat-files/:fileId   the file
// DELETE /api/workspaces/:id/chat-files/:fileId   204 (let go of before it was sent)
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { routePatterns, type ChatFileResponse } from '../../shared/api';
import { ATTACH_LIMITS, type ChatAttachment } from '../../shared/ask';
import { newId } from '../../shared/factories';
import type { ChatImage } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError } from '../http';
import type { Sent } from '../pipeline/askService';
import { safeSegment } from '../storage/sqliteStorage';

/** What may be sent, by ending: pictures the models take, and documents whose words can be read. */
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const DOCUMENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
};
const PLAIN = new Set(['.md', '.markdown', '.txt']);
const FILE_ID = /^chf_[\w-]+$/;

type Params = { id: string };
type FileParams = { id: string; fileId: string };

/** Where the files of the chat of a paper are. */
export const chatFilesDir = (dataDir: string, workspaceId: string) => join(resolve(dataDir), 'sources', safeSegment(workspaceId), 'chat');

/** What was sent with a message, as the model is given it: the words of documents cut to the limits, the pictures. */
export async function sentFiles(dataDir: string, workspaceId: string, ids: string[]): Promise<Sent> {
  const dir = chatFilesDir(dataDir, workspaceId);
  const images: ChatImage[] = [];
  const texts: string[] = [];
  let room: number = ATTACH_LIMITS.allChars;
  let documents = 0;
  for (const id of ids) {
    if (!FILE_ID.test(id)) throw new ApiError('BAD_REQUEST', `No such file: ${id}`);
    const about = await readAbout(dir, id);
    const path = join(dir, `${id}${extname(about.name).toLowerCase()}`);
    if (about.kind === 'image') {
      images.push({ path, mime: about.mime });
      continue;
    }
    documents += 1;
    const words = await readFile(join(dir, `${id}.txt`), 'utf8').catch(() => '');
    const cut = Math.min(ATTACH_LIMITS.documentChars, room);
    room -= Math.min(words.length, cut);
    texts.push(`--- ${about.name} ---\n${words.length > cut ? `${words.slice(0, cut)}\n[… cut]` : words}`);
  }
  const parts = [images.length ? `${images.length} picture${images.length === 1 ? '' : 's'}` : '', documents ? `${documents} document${documents === 1 ? '' : 's'}` : ''].filter(Boolean);
  return { text: texts.join('\n\n'), images, note: parts.length ? `The user sent ${parts.join(' and ')} with the message.` : '' };
}

async function readAbout(dir: string, id: string): Promise<ChatAttachment> {
  try {
    return JSON.parse(await readFile(join(dir, `${id}.json`), 'utf8')) as ChatAttachment;
  } catch {
    throw new ApiError('NOT_FOUND', `No such file: ${id}`);
  }
}

export default async function chatFilesRoutes(app: FastifyInstance, deps: ServerDeps) {
  const dataDir = resolve(deps.dataDir ?? 'data');
  const requireWorkspace = async (id: string) => {
    if (!(await deps.storage.getWorkspaceSnapshot(id))) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
  };

  app.post<{ Params: Params }>(routePatterns.chatFiles, async (req, reply): Promise<ChatFileResponse> => {
    await requireWorkspace(req.params.id);
    if (!req.isMultipart()) throw new ApiError('BAD_REQUEST', 'Expected multipart/form-data with a "file" field');
    const file = await req.file();
    if (!file) throw new ApiError('BAD_REQUEST', 'No file uploaded');
    const name = file.filename || 'file';
    const ext = extname(name).toLowerCase();
    const mime = IMAGE_TYPES[ext] ?? DOCUMENT_TYPES[ext];
    if (!mime) {
      file.file.resume();
      throw new ApiError('UNSUPPORTED_FORMAT', `不能发送这种文件：${name}。可以发图片、PDF、Word、Markdown 或文本文件。`);
    }
    const bytes = await file.toBuffer().catch(() => null);
    if (!bytes || file.file.truncated || bytes.length > ATTACH_LIMITS.bytes) {
      throw new ApiError('BAD_REQUEST', `${name} 超过 10 MB，不能发送。`);
    }
    const dir = chatFilesDir(dataDir, req.params.id);
    await mkdir(dir, { recursive: true });
    const id = newId('chf');
    const path = join(dir, `${id}${ext}`);
    await writeFile(path, bytes);
    const attachment: ChatAttachment = { id, name, kind: IMAGE_TYPES[ext] ? 'image' : 'document', mime, size: bytes.length };
    if (attachment.kind === 'document') {
      let words: string;
      try {
        words = PLAIN.has(ext) ? bytes.toString('utf8') : await readWords(bytes, ext);
      } catch (error) {
        await rm(path, { force: true });
        throw error;
      }
      await writeFile(join(dir, `${id}.txt`), words);
    }
    await writeFile(join(dir, `${id}.json`), JSON.stringify(attachment));
    reply.status(201);
    return { attachment };
  });

  app.get<{ Params: FileParams }>(routePatterns.chatFile, async (req, reply) => {
    const { id, fileId } = req.params;
    if (!FILE_ID.test(fileId)) throw new ApiError('NOT_FOUND', `No such file: ${fileId}`);
    const dir = chatFilesDir(dataDir, id);
    const about = await readAbout(dir, fileId);
    const path = join(dir, `${fileId}${extname(about.name).toLowerCase()}`);
    const size = (await stat(path).catch(() => null))?.size;
    if (size === undefined) throw new ApiError('NOT_FOUND', `No such file: ${fileId}`);
    return reply
      .header('content-type', about.mime)
      .header('content-length', size)
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(about.name)}`)
      .header('cache-control', 'private, max-age=3600')
      .send(createReadStream(path));
  });

  app.delete<{ Params: FileParams }>(routePatterns.chatFile, async (req, reply) => {
    const { id, fileId } = req.params;
    if (!FILE_ID.test(fileId)) throw new ApiError('NOT_FOUND', `No such file: ${fileId}`);
    const dir = chatFilesDir(dataDir, id);
    const about = await readAbout(dir, fileId);
    for (const name of [`${fileId}${extname(about.name).toLowerCase()}`, `${fileId}.txt`, `${fileId}.json`]) await rm(join(dir, name), { force: true });
    return reply.status(204).send();
  });
}

/** The words of a PDF or Word file. One that cannot be read is refused (415), as a file of another kind would be. */
async function readWords(bytes: Buffer, ext: string): Promise<string> {
  try {
    if (ext === '.docx') return (await mammoth.extractRawText({ buffer: bytes })).value;
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true });
    return text;
  } catch {
    throw new ApiError('UNSUPPORTED_FORMAT', '读不出这个文件里的字。');
  }
}

// What the panels say when a call to the model fails. It used to say only "try again or pick another model", while
// the reason (say, the user's Codex default model is not open to their ChatGPT account) stayed hidden.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../src/web/api/client';
import { Notice } from '../../src/web/components/panels/controls';
import { describeError, MODEL_REASON_MAX } from '../../src/web/components/panels/workbench';

const ADVICE = '模型调用失败，请稍后重试，或在「设置」里换一个模型。';
const modelError = (message: string) => new ApiClientError(502, 'MODEL_ERROR', message);

describe('describeError', () => {
  it('a failed model call says what to do and, under it, the reason the model gave', () => {
    const why = "codex CLI failed: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.";
    expect(describeError(modelError(why))).toBe(`${ADVICE}\n原因：${why}`);
  });

  it('also when the error comes as a plain object with a code (a stream event)', () => {
    expect(describeError({ code: 'MODEL_ERROR', message: 'upstream 500' })).toBe(`${ADVICE}\n原因：upstream 500`);
  });

  it('without a reason it says only what to do', () => {
    expect(describeError(modelError(''))).toBe(ADVICE);
    expect(describeError(modelError('   '))).toBe(ADVICE);
  });

  it('a very long reason is cut', () => {
    const text = describeError(modelError('x'.repeat(1000)));
    expect(MODEL_REASON_MAX).toBe(240);
    expect(text.split('\n')[1]).toBe(`原因：${'x'.repeat(240)}…`);
  });

  it('the other known failures read as before, without the server’s words', () => {
    expect(describeError(new ApiClientError(400, 'UNSUPPORTED_FORMAT', 'a.txt'))).toBe('只支持导入 PDF 文件。');
    expect(describeError(new ApiClientError(502, 'INVALID_MODEL_JSON', 'Unexpected token'))).toBe('模型返回的内容格式不对，请重试。');
    expect(describeError(new Error('boom'))).toBe('boom');
  });
});

describe('Notice', () => {
  it('keeps the reason on a line of its own', () => {
    render(<Notice tone="error">{`${ADVICE}\n原因：upstream 500`}</Notice>);
    // on the text inside the shared Notice, which may have a button beside it
    expect((screen.getByRole('alert').firstElementChild as HTMLElement).style.whiteSpace).toBe('pre-line');
  });
});

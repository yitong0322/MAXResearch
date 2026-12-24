import type { ModelGatewayAdapter, PaperParserAdapter, ScholarMetadataAdapter, StorageAdapter } from '../shared/adapters';
import type { BackupService } from './backup/backupService';

export interface ServerDeps {
  storage: StorageAdapter;
  parser?: PaperParserAdapter;
  scholar?: ScholarMetadataAdapter;
  gateway?: ModelGatewayAdapter;
  /**
   * Root of local data. Layout (route A):
   *   <dataDir>/maxresearch.db                         SQLite (StorageAdapter)
   *   <dataDir>/sources/<workspaceId>/<sourceId>/   original PDF + extracted figure images
   *   <dataDir>/model-config.json                   model settings, file mode 0600
   * Default: ./data
   */
  dataDir?: string;
  /** Backups of the data folder (src/server/backup/); absent: the backup routes answer 501. */
  backups?: BackupService;
}

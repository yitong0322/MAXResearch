// Gateway factory used by src/server/main.ts.
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { LocalModelGateway } from './modelGateway';

export { LocalModelGateway } from './modelGateway';

export function createGateway(dataDir: string): ModelGatewayAdapter {
  return new LocalModelGateway({ dataDir });
}

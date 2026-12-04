import { resolveClientConnections } from '../../src/utils/connectionEnvironment';

export default resolveClientConnections(import.meta.env, true);

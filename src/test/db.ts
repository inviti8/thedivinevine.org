// An in-memory database for tests, opened by the same code as the real one and
// loaded with the real migrations.
import { openDatabase, type Db } from '~/lib/db';

export const createTestDb = (): Db => openDatabase(':memory:');

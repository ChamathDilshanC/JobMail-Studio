import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, type Db } from 'mongodb';

/** A real MongoDB engine, so atomic claims and unique indexes are tested. */
export async function startMongo() {
  const server = await MongoMemoryServer.create();
  const client = await new MongoClient(server.getUri()).connect();
  const db: Db = client.db('job_email_generator');
  return {
    client,
    db,
    clear: async () => {
      const collections = await db.collections();
      await Promise.all(collections.map(collection => collection.deleteMany({})));
    },
    stop: async () => {
      await client.close();
      await server.stop();
    },
  };
}

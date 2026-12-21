// Uruchomienie: npm start (z MONGODB_URI albo z bazą w pamięci do pokazu).
const mongoose = require('mongoose');
const { createApp, Company } = require('./app');
const { seed } = require('./seed');

async function main() {
  let uri = process.env.MONGODB_URI;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    const memory = await MongoMemoryServer.create();
    uri = memory.getUri('demo');
    console.log('Baza w pamięci (dane znikną po zamknięciu).');
  }
  await mongoose.connect(uri);
  const { app, kit } = createApp();
  if (!(await Company.estimatedDocumentCount())) console.log('Przykładowe dane:', await seed());
  if (!(await kit.listAdmins()).length) {
    const { password } = await kit.createAdmin({ email: 'owner@example.com', name: 'Właściciel Demo', level: 'owner' });
    console.log(`Konto: owner@example.com, hasło tymczasowe: ${password}`);
  }
  const port = Number(process.env.PORT) || 5001;
  app.listen(port, () => console.log(`Panel: http://localhost:${port}/admin/`));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

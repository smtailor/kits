// Wymyślone dane do pokazu i testów. Nazwy, NIP-y i adresy są losowe.
const { Company, Vehicle, Request } = require('./app');

const CITIES = ['Kraków', 'Gdańsk', 'Poznań', 'Lublin', 'Rzeszów', 'Opole', 'Toruń', 'Kielce'];
const NAMES = ['Alfa', 'Beta', 'Gamma', 'Delta', 'Omega', 'Sigma', 'Kappa', 'Lambda', 'Zeta', 'Theta', 'Jota', 'Epsilon'];
const KINDS = ['Transport', 'Logistyka', 'Serwis', 'Recykling'];
const MAKES = [['Skoda', 'Octavia'], ['Toyota', 'Corolla'], ['Fiat', 'Ducato'], ['Ford', 'Transit'], ['Renault', 'Master'], ['Volkswagen', 'Crafter']];

function nip(i) {
  return String(1000000000 + i * 7919).slice(0, 10);
}

async function seed() {
  const companies = await Company.insertMany(
    NAMES.map((name, i) => ({
      name: `${KINDS[i % KINDS.length]} ${name} sp. z o.o.`,
      nip: nip(i),
      email: `biuro.${name.toLowerCase()}@example.com`,
      phone: `+48 600 ${String(100 + i).padStart(3, '0')} ${String(200 + i * 3).slice(-3)}`,
      city: CITIES[i % CITIES.length],
      status: i % 5 === 4 ? 'blocked' : 'active',
      blockedReason: i % 5 === 4 ? 'Brak opłaty' : undefined,
      validUntil: new Date(Date.UTC(2027, i % 12, 1 + (i % 27))),
    })),
  );
  const vehicles = [];
  companies.forEach((company, i) => {
    for (let k = 0; k < 1 + (i % 3); k++) {
      const [make, model] = MAKES[(i + k) % MAKES.length];
      vehicles.push({
        companyId: String(company._id),
        make,
        model,
        year: String(2008 + ((i * 3 + k) % 16)),
        plate: `KR ${String(10000 + i * 97 + k * 13).slice(-5)}`,
        vin: k % 2 ? '' : `DEMO${String(i).padStart(3, '0')}${k}XYZ12345`,
        mass: { tyres: 20 + ((i * 7 + k * 5) % 40), batteries: (i + k) % 3 ? 12 : 0 },
        keywords: k % 2 ? [] : ['dostawczy', i % 2 ? 'chłodnia' : 'miasto'],
        tyreSets: [
          { code: 'lato', label: 'Letnie', size: '215/65 R16', pressure: 3.2, enabled: true, internal: { supplier: 'demo' } },
          { code: 'zima', label: 'Zimowe', size: '215/65 R16', pressure: 3.4, enabled: k % 2 === 0 },
        ].slice(0, 1 + ((i + k) % 2)),
        // 10 miesięcy wymyślonych kosztów; jeden miesiąc bez danych o paliwie (przerwa w linii).
        costs: Array.from({ length: 10 }, (_, m) => ({
          at: new Date(Date.UTC(2026, m, 1)),
          service: 300 + ((i * 131 + m * 97) % 900),
          fuel: m === 6 ? null : 1400 + ((i * 53 + m * 211) % 700),
        })),
      });
    }
  });
  const savedVehicles = await Vehicle.insertMany(vehicles);
  await Request.insertMany(
    companies.slice(0, 6).map((company, i) => ({
      companyId: company._id,
      vehicleId: String(savedVehicles.find((v) => v.companyId === String(company._id))._id),
      subject: ['Odbiór opon', 'Przegląd', 'Wymiana akumulatora', 'Korekta masy', 'Odbiór oleju', 'Zmiana danych'][i],
      message: 'Zgłoszenie testowe (dane wymyślone).',
      status: i < 4 ? 'pending' : 'approved',
      createdAt: new Date(Date.now() - i * 3600 * 1000 * 7),
    })),
  );
  return { companies: companies.length, vehicles: savedVehicles.length };
}

module.exports = { seed };

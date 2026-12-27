const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/../.env' });
const Package = require('../models/Package');
const { STATIC_PACKAGES } = require('../constants/packagesCatalog');

async function updatePackages() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB Atlas...');

  await Package.deleteMany({});

  const created = await Package.insertMany(STATIC_PACKAGES);
  console.log(`Successfully synced ${created.length} static packages in MongoDB:`);
  created.forEach((p) => {
    console.log(`- ${p.name} (₹${p.price}) [${p.pricing.length} pricing tiers, ${p.features.length} features]`);
  });

  process.exit(0);
}

updatePackages().catch((err) => {
  console.error('Error updating packages:', err);
  process.exit(1);
});

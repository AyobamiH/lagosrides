require('../env');
const mongoose = require('mongoose');
const User = require('../models/User');

const MONGO_URI = process.env.MONGODB_URI;

async function run() {
  if (!MONGO_URI) {
    console.error('MONGODB_URI not set in .env');
    process.exit(1);
  }
  await mongoose.connect(MONGO_URI);
  const phone = '08000000000';
  const user = await User.findOne({ phone }).exec();
  if (!user) {
    console.error('Test user not found. Run scripts/seedUser.js first.');
    await mongoose.disconnect();
    process.exit(1);
  }
  console.log('Test user id:', user._id.toString());
  await mongoose.disconnect();
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});

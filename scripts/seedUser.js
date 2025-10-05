require('../env');
const mongoose = require('mongoose');
const User = require('../models/User');

const MONGO_URI = process.env.MONGODB_URI;

async function seed() {
  if (!MONGO_URI) {
    console.error('MONGODB_URI not set in .env');
    process.exit(1);
  }

  await mongoose.connect(MONGO_URI);

  const phone = '08000000000';
  const update = {
    name: 'Test Rider',
    email: 'testrider@example.com',
    paymentMethods: [{ type: 'card', last4: '4242', token: 'card_tok_test' }],
    walletBalance: 1000
  };

  const user = await User.findOneAndUpdate({ phone }, update, { upsert: true, new: true, setDefaultsOnInsert: true });
  console.log('Seeded user id:', user._id.toString());
  await mongoose.disconnect();
}

seed().catch(err => {
  console.error(err);
  process.exit(1);
});

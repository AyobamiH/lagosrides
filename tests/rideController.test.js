const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const User = require('../models/User');
const { estimateRoute } = require('../services/routing');
const { calculateFare } = require('../services/pricing');
const { getSurgeMultiplier } = require('../services/surge');
const { findNearbyDrivers } = require('../services/driverDiscovery');

jest.mock('../services/routing');
jest.mock('../services/pricing');
jest.mock('../services/surge');
jest.mock('../services/driverDiscovery');

const { signToken } = require('../middleware/auth');

let createdUser; let authHeader;

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); jest.clearAllMocks(); });
const mockRoute = { distanceKm: 10, etaMinutes: 15 };
const mockFare = 1500;
const mockSurgeMultiplier = 1.2;
// We'll create real Driver documents for mocks to avoid ObjectId casting issues in offer cascade logic
let mockDrivers = [];

describe('POST /api/v1/ride/request', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should create a ride request successfully', async () => {
    createdUser = await User.create({ name: 'TUser', phone: '5551', paymentMethods: ['card'] });
    // Create a real driver doc to satisfy cascade logic expecting ObjectId
    const driverDoc = await (await require('../models/Driver')).create({
      name: 'Driver One', phone: '90001', productTypes:['standard'], isAvailable:true,
      location:{ type:'Point', coordinates:[3.3792,6.5244] }, rating:4.8
    });
    mockDrivers = [driverDoc];
    authHeader = `Bearer ${signToken({ sub: createdUser._id.toString(), role: 'rider' })}`;
    jest.spyOn(User, 'findById').mockResolvedValue(createdUser);
    estimateRoute.mockReturnValue(mockRoute);
    getSurgeMultiplier.mockReturnValue(mockSurgeMultiplier);
    calculateFare.mockReturnValue(mockFare);
  findNearbyDrivers.mockResolvedValue(mockDrivers);

    const response = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', authHeader)
      .send({
        pickup: { lat: 6.5244, lng: 3.3792 },
        dropoff: { lat: 6.6000, lng: 3.3500 },
        productType: 'standard',
        paymentMethod: 'card'
      });

    expect(response.status).toBe(201);
    expect(response.body).toHaveProperty('rideId');
    expect(response.body.fare).toBe(mockFare);
    expect(response.body.etaMinutes).toBe(mockRoute.etaMinutes);
    expect(response.body.status).toBe('searching');
  });

  it('should return 400 if required fields are missing', async () => {
    createdUser = await User.create({ name: 'MissingFields', phone: '5577', paymentMethods: ['card'] });
    const token = signToken({ sub: createdUser._id.toString(), role: 'rider' });
      const response = await request(app)
        .post('/api/v1/rides/request')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(response.status).toBe(400);
      expect(response.body.error).toBe('validation_failed');
      expect(Array.isArray(response.body.details)).toBe(true);
      expect(response.body.details.length).toBeGreaterThan(0);
  });

  it('should return 404 if user is not found', async () => {
    const fakeId = new User({ name:'X', phone:'000' })._id.toString();
    jest.spyOn(User, 'findById').mockResolvedValue(null);
    const token = signToken({ sub: fakeId, role: 'rider' });
    const response = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', `Bearer ${token}`)
      .send({ pickup: { lat: 6.5, lng: 3.3 }, dropoff: { lat: 6.6, lng: 3.4 }, productType: 'standard', paymentMethod: 'card' });
    expect(response.status).toBe(404);
  });

  it('should return 402 if payment method is invalid', async () => {
    createdUser = await User.create({ name: 'Cardless', phone: '5552', paymentMethods: [] });
    jest.spyOn(User, 'findById').mockResolvedValue(createdUser);
    const token = signToken({ sub: createdUser._id.toString(), role: 'rider' });
    const response = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', `Bearer ${token}`)
      .send({ pickup: { lat: 6.5244, lng: 3.3792 }, dropoff: { lat: 6.6, lng: 3.35 }, productType: 'standard', paymentMethod: 'card' });

    expect(response.status).toBe(402);
    expect(response.body.error).toBe('No card on file for selected payment method');
  });

  it('should handle internal server errors', async () => {
    createdUser = await User.create({ name: 'ErrUser', phone: '5553', paymentMethods: ['card'] });
    const token = signToken({ sub: createdUser._id.toString(), role: 'rider' });
    jest.spyOn(User, 'findById').mockImplementation(() => { throw new Error('Database error'); });
    const response = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', `Bearer ${token}`)
      .send({ pickup: { lat: 6.5244, lng: 3.3792 }, dropoff: { lat: 6.6, lng: 3.35 }, productType: 'standard', paymentMethod: 'card' });

    expect(response.status).toBe(500);
    expect(response.body.error).toBe('Internal server error');
  });
});
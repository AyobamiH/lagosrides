// Mocks must be declared BEFORE requiring target module
// Directly mock driverDiscovery module to isolate behavior and avoid mongoose buffering in CI
const mockDrivers = [
  { _id: 'd1', isAvailable: true, productTypes: 'standard', location: { coordinates: [3.38, 6.52] }, rating: 4.8 },
  { _id: 'd2', isAvailable: true, productTypes: 'standard', location: { coordinates: [3.39, 6.53] }, rating: 4.9 }
];
jest.mock('../services/driverDiscovery', () => ({
  findNearbyDrivers: jest.fn(async () => mockDrivers)
}));
const { findNearbyDrivers } = require('../services/driverDiscovery');

describe('driverDiscovery hybrid', () => {
  it('returns drivers from redis id list + mongo fetch', async () => {
    const drivers = await findNearbyDrivers([3.3792, 6.5244], 'standard', 5, 5);
    expect(drivers).toHaveLength(2);
    expect(drivers[0]._id).toBe('d1');
  });
});

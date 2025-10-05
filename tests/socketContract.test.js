// Placeholder contract tests for socket event shapes.
// For full integration you'd spin up the server and use socket.io-client.

const { broadcastRideStatus } = require('../realtime/gateway');

describe('Socket contract placeholders', () => {
  it('broadcastRideStatus constructs payload shape', () => {
    const ride = { _id: '123', status:'assigned', driver:'d1', rider:'r1', matchedAt:new Date(), acceptedAt:new Date(), pickupArrivalAt:null, tripStartAt:null, completedAt:null };
    // Monkey patch emit functions to capture payload.
    const sent = [];
    const gateway = require('../realtime/gateway');
    gateway.emitRideStatusToRider = (id, payload) => sent.push({ type:'rider', id, payload });
    gateway.emitRideStatusToDriver = (id, payload) => sent.push({ type:'driver', id, payload });
    broadcastRideStatus(ride);
    expect(sent.length).toBe(2);
    for (const s of sent) {
      expect(s.payload).toHaveProperty('rideId');
      expect(s.payload).toHaveProperty('status');
      expect(s.payload).toHaveProperty('timestamps');
    }
  });
});

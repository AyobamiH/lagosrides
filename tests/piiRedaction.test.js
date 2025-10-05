const { redactSnapshot } = require('../services/pii');

describe('PII Redaction', () => {
  test('redacts configured fields', () => {
    const snap = { user: { phone: '+1234567', name: 'Alice' }, rider: { phone: '+999' }, metadata: { cardPan: '4111111111111111' } };
    const { snapshot, piiFields, redacted } = redactSnapshot(snap);
    expect(redacted).toBe(true);
    expect(piiFields).toEqual(expect.arrayContaining(['user.phone','rider.phone','metadata.cardPan']));
    expect(snapshot.user.phone).toBe('[REDACTED]');
    expect(snapshot.rider.phone).toBe('[REDACTED]');
    expect(snapshot.metadata.cardPan).toBe('[REDACTED]');
  });
});
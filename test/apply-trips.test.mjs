import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeTrips, formatTrips } from '../scanner/apply-trips.mjs';

test('phone trips are cleaned up before they are saved', () => {
  const doc = sanitizeTrips({ version: 1, trips: [
    { id: 'montreal-ab12', name: ' Montreal  Jan 15 to Jan 18 ', to: ['yul', 'XX', 'YUL'], from: [], returnTo: [], toPlace: 'Montreal', fromPlace: null,
      earliest: '2027-01-15', latest: '2027-01-15', minNights: 3, maxNights: 3, maxPrice: null, paused: false, extra: 'dropped' },
    { name: 'No airports', to: [] },
    { id: 'bad', name: '<b>x</b>', to: ['LIS'], earliest: 'soon', minNights: '500' },
  ] });
  assert.equal(doc.trips.length, 2);
  assert.deepEqual(doc.trips[0], { id: 'montreal-ab12', name: 'Montreal Jan 15 to Jan 18', to: ['YUL'], from: [], returnTo: [],
    earliest: '2027-01-15', latest: '2027-01-15', minNights: 3, maxNights: 3, maxPrice: null, paused: false, toPlace: 'Montreal' });
  assert.equal(doc.trips[1].name, 'b x /b');
  assert.equal(doc.trips[1].earliest, null);
  assert.equal(doc.trips[1].minNights, 60);
  assert.deepEqual(JSON.parse(formatTrips(doc)), doc);
});

test('a file that is not a trips list is refused', () => {
  assert.throws(() => sanitizeTrips({ hello: 1 }), /not a trips file/);
  assert.throws(() => sanitizeTrips({ trips: new Array(51).fill({ name: 'a', to: ['LIS'] }) }), /too many/);
});

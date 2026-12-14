const request = require('supertest');
const { app } = require('../src/server');
const User        = require('../src/models/User');
const Listing     = require('../src/models/Listing');
const Thread      = require('../src/models/Thread');
const Message     = require('../src/models/Message');
const Rating      = require('../src/models/Rating');
const SavedSearch = require('../src/models/SavedSearch');
const Report      = require('../src/models/Report');
const { cloudinary } = require('../src/config/cloudinary');
const { createUser, createListing, createThread, auth } = require('./helpers/factory');

const IMG = (folder, id) => `https://res.cloudinary.com/demo/image/upload/v1/knightmarket/${folder}/${id}.jpg`;

// ── Reports ──────────────────────────────────────────────────────────────────

describe('POST /api/reports', () => {
  it('reports a listing once, and a repeat returns the open report', async () => {
    const { user: seller } = await createUser();
    const { token } = await createUser();
    const listing = await createListing(seller);

    const body = { targetType: 'listing', targetId: String(listing._id), reason: 'Spam', details: 'posted 5 times' };
    const first = await request(app).post('/api/reports').set(auth(token)).send(body);
    expect(first.status).toBe(201);

    const again = await request(app).post('/api/reports').set(auth(token)).send(body);
    expect(again.status).toBe(200);
    expect(again.body.data.reportId).toBe(first.body.data.reportId);

    const report = await Report.findById(first.body.data.reportId);
    expect(String(report.reportedUser)).toBe(String(seller._id));
    expect(report.listingSnapshot.title).toBe(listing.title);
  });

  it('rejects reporting yourself, unknown reasons, and guests', async () => {
    const { user, token } = await createUser();
    const listing = await createListing(user);

    const self = await request(app).post('/api/reports').set(auth(token))
      .send({ targetType: 'listing', targetId: String(listing._id), reason: 'Spam' });
    expect(self.status).toBe(400);

    const { user: other } = await createUser();
    const badReason = await request(app).post('/api/reports').set(auth(token))
      .send({ targetType: 'user', targetId: String(other._id), reason: 'Bogus' });
    expect(badReason.status).toBe(400);

    const guest = await request(app).post('/api/reports')
      .send({ targetType: 'user', targetId: String(other._id), reason: 'Spam' });
    expect(guest.status).toBe(401);
  });
});

describe('admin reports', () => {
  it('lists, resolves and counts open reports; admins only', async () => {
    const { token: adminToken } = await createUser({ role: 'admin' });
    const { user: target } = await createUser();
    const { token } = await createUser();
    const created = await request(app).post('/api/reports').set(auth(token))
      .send({ targetType: 'user', targetId: String(target._id), reason: 'Harassment' });

    const forbidden = await request(app).get('/api/admin/reports').set(auth(token));
    expect(forbidden.status).toBe(403);

    const list = await request(app).get('/api/admin/reports?status=open').set(auth(adminToken));
    expect(list.status).toBe(200);
    expect(list.body.data.reports).toHaveLength(1);
    expect(list.body.data.reports[0].reportedUser.name).toBe(target.name);

    let stats = await request(app).get('/api/admin/stats').set(auth(adminToken));
    expect(stats.body.data.reports.open).toBe(1);

    const resolved = await request(app).patch(`/api/admin/reports/${created.body.data.reportId}`)
      .set(auth(adminToken)).send({ status: 'resolved', adminNote: 'Warned the user' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.report.resolvedAt).toBeTruthy();

    stats = await request(app).get('/api/admin/stats').set(auth(adminToken));
    expect(stats.body.data.reports.open).toBe(0);
  });
});

// ── Blocking ─────────────────────────────────────────────────────────────────

describe('blocking a user', () => {
  it('hides their listings and pins, and stops new conversations both ways', async () => {
    const { user: me, token } = await createUser();
    const { user: them, token: theirToken } = await createUser();
    const theirListing = await createListing(them, { title: 'Their desk' });
    const myListing    = await createListing(me, { title: 'My lamp' });

    const blocked = await request(app).post(`/api/users/${them._id}/block`).set(auth(token));
    expect(blocked.status).toBe(200);

    const browse = await request(app).get('/api/listings').set(auth(token));
    expect(browse.body.data.listings.map((l) => l.title)).toEqual(['My lamp']);
    const pins = await request(app).get('/api/listings/map').set(auth(token));
    expect(pins.body.data.pins.map((l) => l.title)).toEqual(['My lamp']);
    const guest = await request(app).get('/api/listings');
    expect(guest.body.data.listings).toHaveLength(2);

    const mine = await request(app).post('/api/threads').set(auth(token)).send({ listingId: String(theirListing._id) });
    expect(mine.status).toBe(403);
    const theirs = await request(app).post('/api/threads').set(auth(theirToken)).send({ listingId: String(myListing._id) });
    expect(theirs.status).toBe(403);

    const profile = await request(app).get(`/api/users/${them._id}`).set(auth(token));
    expect(profile.body.data.profile.isBlocked).toBe(true);

    const list = await request(app).get('/api/users/me/blocked').set(auth(token));
    expect(list.body.data.users).toEqual([expect.objectContaining({ name: them.name })]);
    expect(list.body.data.users[0].email).toBeUndefined();
  });

  it('blocks existing conversations, and unblocking leaves hand-blocked ones alone', async () => {
    const { user: me, token } = await createUser();
    const { user: them, token: theirToken } = await createUser();
    const a = await createThread(await createListing(them), me);
    const b = await createThread(await createListing(them), me);

    // b was blocked by hand before the user block
    await request(app).patch(`/api/threads/${b._id}/block`).set(auth(token));
    await request(app).post(`/api/users/${them._id}/block`).set(auth(token));

    const send = await request(app).post(`/api/threads/${a._id}/messages`).set(auth(theirToken)).send({ body: 'hi' });
    expect(send.status).toBe(403);

    // A thread can't be unblocked on its own while the user block stands
    const toggle = await request(app).patch(`/api/threads/${a._id}/block`).set(auth(token));
    expect(toggle.status).toBe(400);

    await request(app).delete(`/api/users/${them._id}/block`).set(auth(token));
    expect((await Thread.findById(a._id)).blockedBy).toHaveLength(0);
    expect((await Thread.findById(b._id)).blockedBy.map(String)).toEqual([String(me._id)]);
  });

  it('keeps blocked users out of saved-search alert emails', async () => {
    const { sendSavedSearchAlerts } = require('../src/utils/cron');
    const { sendSavedSearchMatchesEmail } = require('../src/utils/email');
    const { user: me } = await createUser();
    const { user: them } = await createUser();
    const { user: other } = await createUser();
    await SavedSearch.create({ user: me._id, label: 'Books', filters: { category: 'Textbooks' }, lastNotifiedAt: new Date(Date.now() - 60000) });
    await User.updateOne({ _id: me._id }, { blockedUsers: [them._id] });
    await createListing(them, { title: 'Blocked seller book' });
    await createListing(other, { title: 'Fine book' });

    await sendSavedSearchAlerts();
    const titles = sendSavedSearchMatchesEmail.mock.calls[0][3].map((l) => l.title);
    expect(titles).toEqual(['Fine book']);
  });

  it("can't block yourself or an admin", async () => {
    const { user: me, token } = await createUser();
    const { user: admin } = await createUser({ role: 'admin' });
    expect((await request(app).post(`/api/users/${me._id}/block`).set(auth(token))).status).toBe(400);
    expect((await request(app).post(`/api/users/${admin._id}/block`).set(auth(token))).status).toBe(400);
  });
});

// ── Account deletion ─────────────────────────────────────────────────────────

describe('DELETE /api/auth/me', () => {
  it('needs the right password, and admins cannot delete themselves', async () => {
    const { token } = await createUser();
    expect((await request(app).delete('/api/auth/me').set(auth(token)).send({})).status).toBe(400);
    expect((await request(app).delete('/api/auth/me').set(auth(token)).send({ password: 'wrong1234' })).status).toBe(400);

    const { token: adminToken } = await createUser({ role: 'admin' });
    expect((await request(app).delete('/api/auth/me').set(auth(adminToken)).send({ password: 'password123' })).status).toBe(403);
  });

  it('removes the account and everything tied to it', async () => {
    const { user: me, token } = await createUser({ avatarUrl: IMG('avatars', 'me') });
    const { user: buyer } = await createUser();
    const { user: other } = await createUser();
    const myListing    = await createListing(me, { images: [IMG('listings', 'mine'), 'https://images.example.com/stock.jpg'] });
    const otherListing = await createListing(other);

    await User.updateOne({ _id: buyer._id }, { favorites: [myListing._id], blockedUsers: [me._id] });
    const t1 = await createThread(myListing, buyer);
    const t2 = await createThread(otherListing, me);
    await Message.create({ thread: t1._id, sender: buyer._id, body: 'still available?' });
    await Message.create({ thread: t2._id, sender: me._id, body: 'hi' });
    await Rating.create({ thread: t2._id, fromUser: me._id, toUser: other._id, score: 1 });
    await Rating.create({ thread: t1._id, fromUser: buyer._id, toUser: other._id, score: 5 });
    await User.updateOne({ _id: other._id }, { ratingAvg: 3, ratingCount: 2 });
    await SavedSearch.create({ user: me._id, label: 'Desks' });
    const filed = await Report.create({ reporter: me._id, targetType: 'user', reportedUser: other._id, reason: 'Harassment' });
    const about = await Report.create({ reporter: buyer._id, targetType: 'user', reportedUser: me._id, reason: 'Spam' });

    const res = await request(app).delete('/api/auth/me').set(auth(token)).send({ password: 'password123' });
    expect(res.status).toBe(200);

    expect(await User.findById(me._id)).toBeNull();
    expect(await Listing.countDocuments({ owner: me._id })).toBe(0);
    expect(await Thread.countDocuments({ participants: me._id })).toBe(0);
    expect(await Message.countDocuments({ thread: { $in: [t1._id, t2._id] } })).toBe(0);
    expect(await Rating.countDocuments({ fromUser: me._id })).toBe(0);
    expect(await SavedSearch.countDocuments({ user: me._id })).toBe(0);

    const buyerNow = await User.findById(buyer._id);
    expect(buyerNow.favorites).toHaveLength(0);
    expect(buyerNow.blockedUsers).toHaveLength(0);

    const otherNow = await User.findById(other._id);
    expect(otherNow.ratingCount).toBe(1);
    expect(otherNow.ratingAvg).toBe(5);

    // Reports stay for moderators, with the deleted user's id cleared
    const filedNow = await Report.findById(filed._id);
    expect(filedNow.reporter).toBeUndefined();
    expect(filedNow.status).toBe('open');
    const aboutNow = await Report.findById(about._id);
    expect(aboutNow.reportedUser).toBeUndefined();
    expect(aboutNow.status).toBe('dismissed');

    // Only our own Cloudinary uploads are destroyed
    const destroyed = cloudinary.uploader.destroy.mock.calls.map((c) => c[0]).sort();
    expect(destroyed).toEqual(['knightmarket/avatars/me', 'knightmarket/listings/mine']);

    const after = await request(app).get('/api/auth/me').set(auth(token));
    expect(after.status).toBe(401);
  });

  it("keeps the other seller's completed sales and fixes favorite counts", async () => {
    const { user: me, token } = await createUser();
    const { user: seller } = await createUser();
    const listing = await createListing(seller, { favoriteCount: 1 });
    const sale = await createThread(listing, me);
    await Thread.updateOne({ _id: sale._id }, { 'meetup.status': 'completed', 'meetup.confirmedBy': [me._id, seller._id] });
    await Message.create({ thread: sale._id, sender: me._id, body: 'thanks!' });
    await User.updateOne({ _id: me._id }, { favorites: [listing._id] });

    expect((await request(app).get(`/api/users/${seller._id}`)).body.data.profile.salesCount).toBe(1);
    await request(app).delete('/api/auth/me').set(auth(token)).send({ password: 'password123' });

    expect((await request(app).get(`/api/users/${seller._id}`)).body.data.profile.salesCount).toBe(1);
    const kept = await Thread.findById(sale._id);
    expect(kept.participants.map(String)).toEqual([String(seller._id)]);
    expect(kept.deletedBy.map(String)).toEqual([String(seller._id)]);
    expect(await Message.countDocuments({ thread: sale._id })).toBe(0);
    expect((await Listing.findById(listing._id)).favoriteCount).toBe(0);
  });

  it('admin delete runs the same cleanup', async () => {
    const { token: adminToken } = await createUser({ role: 'admin' });
    const { user: target } = await createUser();
    const { user: buyer } = await createUser();
    const listing = await createListing(target);
    await createThread(listing, buyer);

    const res = await request(app).delete(`/api/admin/users/${target._id}`).set(auth(adminToken));
    expect(res.status).toBe(200);
    expect(await Listing.countDocuments({ owner: target._id })).toBe(0);
    expect(await Thread.countDocuments({ participants: target._id })).toBe(0);
  });
});

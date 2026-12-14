const request = require('supertest');
const { app } = require('../src/server');
const Listing = require('../src/models/Listing');
const User = require('../src/models/User');
const { cloudinary } = require('../src/config/cloudinary');
const { createUser, createListing, auth } = require('./helpers/factory');

const IMG = (id) => `https://res.cloudinary.com/demo/image/upload/v1/knightmarket/listings/${id}.jpg`;

const validBody = {
  title: 'Mini fridge',
  description: 'Works great',
  price: 60,
  category: 'Dorm & Home',
  condition: 'Good',
  campus: 'Main Campus',
};

describe('POST /api/listings', () => {
  it('creates a listing owned by the caller', async () => {
    const { user, token } = await createUser();
    const res = await request(app)
      .post('/api/listings')
      .set(auth(token))
      .set('X-Test-Images', IMG('fridge'))
      .send({ ...validBody, owner: '000000000000000000000000' }); // owner in body is ignored

    expect(res.status).toBe(201);
    expect(res.body.data.listing.owner._id).toBe(String(user._id));
    expect(res.body.data.listing.images).toEqual([IMG('fridge')]);
    expect(res.body.data.listing.status).toBe('active');
  });

  it('requires login', async () => {
    const res = await request(app).post('/api/listings').set('X-Test-Images', IMG('x')).send(validBody);
    expect(res.status).toBe(401);
  });

  it('requires at least one image', async () => {
    const { token } = await createUser();
    const res = await request(app).post('/api/listings').set(auth(token)).send(validBody);
    expect(res.status).toBe(400);
  });

  it.each([
    ['a missing title', { title: '' }],
    ['a negative price', { price: -5 }],
    ['an unknown category', { category: 'Weapons' }],
    ['an unknown campus', { campus: 'Gainesville' }],
  ])('rejects %s', async (_label, override) => {
    const { token } = await createUser();
    const res = await request(app)
      .post('/api/listings')
      .set(auth(token))
      .set('X-Test-Images', IMG('x'))
      .send({ ...validBody, ...override });
    expect(res.status).toBe(400);
    expect(await Listing.countDocuments()).toBe(0);
  });
});

describe('GET /api/listings', () => {
  it('shows active and pending listings but hides off-market ones', async () => {
    const { user } = await createUser();
    await createListing(user, { title: 'Active one' });
    await createListing(user, { title: 'Pending one', status: 'pending' });
    await createListing(user, { title: 'Sold one', status: 'offMarket' });

    const res = await request(app).get('/api/listings');
    expect(res.status).toBe(200);
    const titles = res.body.data.listings.map((l) => l.title).sort();
    expect(titles).toEqual(['Active one', 'Pending one']);
    expect(res.body.data.pagination.total).toBe(2);
  });

  it('filters by search text, category and price', async () => {
    const { user } = await createUser();
    await createListing(user, { title: 'Chemistry book', price: 20 });
    await createListing(user, { title: 'Desk lamp', category: 'Dorm & Home', price: 15 });
    await createListing(user, { title: 'Physics book', price: 90 });

    const res = await request(app)
      .get('/api/listings')
      .query({ search: 'book', category: 'Textbooks', maxPrice: 50 });
    expect(res.body.data.listings.map((l) => l.title)).toEqual(['Chemistry book']);
  });

  it('treats search text literally, not as a regex', async () => {
    const { user } = await createUser();
    await createListing(user, { title: 'Plain title' });
    const res = await request(app).get('/api/listings').query({ search: '.*' });
    expect(res.status).toBe(200);
    expect(res.body.data.listings).toHaveLength(0);
  });

  it('does not include seller emails in browse results', async () => {
    const { user } = await createUser();
    await createListing(user);
    const res = await request(app).get('/api/listings');
    expect(res.body.data.listings[0].owner.email).toBeUndefined();
  });
});

describe('GET /api/listings/:id', () => {
  it('returns an active listing to guests', async () => {
    const { user } = await createUser();
    const listing = await createListing(user);
    const res = await request(app).get(`/api/listings/${listing._id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Calculus textbook');
    expect(res.body.data.isOwnListing).toBeFalsy();
  });

  it('hides off-market listings from everyone but the owner', async () => {
    const { user: owner, token: ownerToken } = await createUser();
    const { token: otherToken } = await createUser();
    const listing = await createListing(owner, { status: 'offMarket' });

    expect((await request(app).get(`/api/listings/${listing._id}`)).status).toBe(404);
    expect((await request(app).get(`/api/listings/${listing._id}`).set(auth(otherToken))).status).toBe(404);
    expect((await request(app).get(`/api/listings/${listing._id}`).set(auth(ownerToken))).status).toBe(200);
  });

  // Known bug, part of the error-handling fix in the server security PR:
  // a malformed id currently returns 500 with the raw Mongoose cast error.
  // Enable once that PR merges.
  it.skip('returns 400 for a malformed id', async () => {
    expect((await request(app).get('/api/listings/not-an-id')).status).toBe(400);
  });

  // Known bug, being fixed in the server security PR: the listing detail
  // response includes the seller's email address. Enable once that PR merges.
  it.skip('does not expose the seller email', async () => {
    const { user } = await createUser();
    const listing = await createListing(user);
    const res = await request(app).get(`/api/listings/${listing._id}`);
    expect(res.body.data.owner.email).toBeUndefined();
  });
});

describe('editing and deleting', () => {
  let owner, ownerToken, otherToken, adminToken, listing;

  beforeEach(async () => {
    ({ user: owner, token: ownerToken } = await createUser());
    ({ token: otherToken } = await createUser());
    ({ token: adminToken } = await createUser({ role: 'admin' }));
    listing = await createListing(owner, { images: [IMG('one'), IMG('two')] });
  });

  const update = (token, body) =>
    request(app).put(`/api/listings/${listing._id}`).set(auth(token)).send({ ...validBody, ...body });

  it('lets the owner edit and records a price drop', async () => {
    const res = await update(ownerToken, { title: 'Calc book', price: 25 });
    expect(res.status).toBe(200);

    const saved = await Listing.findById(listing._id);
    expect(saved.title).toBe('Calc book');
    expect(saved.price).toBe(25);
    expect(saved.previousPrice).toBe(40);
    expect(saved.priceDroppedAt).toBeInstanceOf(Date);
  });

  it('stops other users from editing', async () => {
    const res = await update(otherToken, { title: 'Hijacked' });
    expect(res.status).toBe(403);
    expect((await Listing.findById(listing._id)).title).toBe('Calculus textbook');
  });

  it('lets an admin edit', async () => {
    expect((await update(adminToken, { title: 'Moderated' })).status).toBe(200);
  });

  it('does not let an edit change the owner', async () => {
    const { user: other } = await createUser();
    await update(ownerToken, { owner: String(other._id) });
    expect(String((await Listing.findById(listing._id)).owner)).toBe(String(owner._id));
  });

  it('lets only the owner or an admin change status', async () => {
    const setStatus = (token) =>
      request(app).patch(`/api/listings/${listing._id}/status`).set(auth(token)).send({ status: 'pending' });

    expect((await setStatus(otherToken)).status).toBe(403);
    expect((await setStatus(ownerToken)).status).toBe(200);
    expect((await Listing.findById(listing._id)).status).toBe('pending');
  });

  it('stops other users from deleting', async () => {
    const res = await request(app).delete(`/api/listings/${listing._id}`).set(auth(otherToken));
    expect(res.status).toBe(403);
    expect(await Listing.exists({ _id: listing._id })).toBeTruthy();
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it('lets the owner delete, removing images and favorites', async () => {
    const { user: fan } = await createUser();
    await User.updateOne({ _id: fan._id }, { favorites: [listing._id] });

    const res = await request(app).delete(`/api/listings/${listing._id}`).set(auth(ownerToken));
    expect(res.status).toBe(200);
    expect(await Listing.exists({ _id: listing._id })).toBeFalsy();
    expect(cloudinary.uploader.destroy).toHaveBeenCalledTimes(2);
    expect((await User.findById(fan._id)).favorites).toHaveLength(0);
  });

  it('lets the owner remove one of their images', async () => {
    const res = await request(app)
      .delete(`/api/listings/${listing._id}/image`)
      .set(auth(ownerToken))
      .send({ imageUrl: IMG('two') });
    expect(res.status).toBe(200);
    expect(res.body.data.images).toEqual([IMG('one')]);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('knightmarket/listings/two');
  });

  it('will not remove the last image', async () => {
    const single = await createListing(owner);
    const res = await request(app)
      .delete(`/api/listings/${single._id}/image`)
      .set(auth(ownerToken))
      .send({ imageUrl: single.images[0] });
    expect(res.status).toBe(400);
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it('stops other users from removing images', async () => {
    const res = await request(app)
      .delete(`/api/listings/${listing._id}/image`)
      .set(auth(otherToken))
      .send({ imageUrl: IMG('two') });
    expect(res.status).toBe(403);
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  // Known bug, being fixed in the server security PR: deleteImage destroys
  // whatever imageUrl it is given, so a seller can delete the photos of
  // someone else's listing through their own. Enable once that PR merges.
  it.skip("will not delete an image that isn't on this listing", async () => {
    const { user: victim } = await createUser();
    const victimListing = await createListing(victim, { images: [IMG('victim')] });

    const res = await request(app)
      .delete(`/api/listings/${listing._id}/image`)
      .set(auth(ownerToken))
      .send({ imageUrl: victimListing.images[0] });

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });
});

describe('favorites', () => {
  it('toggles a favorite on and off and keeps the count', async () => {
    const { user: owner } = await createUser();
    const { user: fan, token } = await createUser();
    const listing = await createListing(owner);

    const on = await request(app).post(`/api/listings/${listing._id}/favorite`).set(auth(token));
    expect(on.body.data).toEqual({ isFavorited: true, favoriteCount: 1 });
    expect((await User.findById(fan._id)).favorites.map(String)).toEqual([String(listing._id)]);

    const off = await request(app).post(`/api/listings/${listing._id}/favorite`).set(auth(token));
    expect(off.body.data).toEqual({ isFavorited: false, favoriteCount: 0 });
  });

  it("won't let owners favorite their own listing", async () => {
    const { user: owner, token } = await createUser();
    const listing = await createListing(owner);
    const res = await request(app).post(`/api/listings/${listing._id}/favorite`).set(auth(token));
    expect(res.status).toBe(400);
  });
});

describe('error responses', () => {
  // Known bug, being fixed in the server security PR: unexpected errors send
  // the raw internal error message to the client. Enable once that PR merges.
  it.skip('do not leak internal error details', async () => {
    const spy = jest.spyOn(Listing, 'countDocuments').mockRejectedValueOnce(
      new Error('connect ECONNREFUSED 10.0.0.5:27017 secret-db-host')
    );
    const res = await request(app).get('/api/listings');
    spy.mockRestore();

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret-db-host');
  });
});

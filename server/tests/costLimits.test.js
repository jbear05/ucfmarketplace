/**
 * Limits that keep Cloudinary storage and Resend email from growing without
 * bound: uploads from failed requests are deleted, listings hold at most 10
 * images, a replaced avatar is deleted, uploads are rate limited per user and
 * account emails per address.
 */
const request = require('supertest');
const { app } = require('../src/server');
const Listing = require('../src/models/Listing');
const User = require('../src/models/User');
const { cloudinary } = require('../src/config/cloudinary');
const { sendPasswordResetEmail, sendVerificationEmail } = require('../src/utils/email');
const { createUser, createListing, auth } = require('./helpers/factory');

const IMG = (folder, id) => `https://res.cloudinary.com/demo/image/upload/v1/knightmarket/${folder}/${id}.jpg`;
const LISTING_IMG = (id) => IMG('listings', id);
const destroyed = () => cloudinary.uploader.destroy.mock.calls.map(([id]) => id);
// Uploads are deleted when the response closes, just after supertest resolves
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const validBody = {
  title: 'Desk lamp',
  description: 'Bright, adjustable',
  price: 15,
  category: 'Dorm & Home',
  condition: 'Good',
  campus: 'Main Campus',
};

describe('uploads from a request that fails', () => {
  it('are deleted when a new listing is rejected', async () => {
    const { token } = await createUser();
    const res = await request(app)
      .post('/api/listings')
      .set(auth(token))
      .set('X-Test-Images', [LISTING_IMG('a'), LISTING_IMG('b')].join(','))
      .send({ ...validBody, title: '' });

    expect(res.status).toBe(400);
    await settle();
    expect(destroyed().sort()).toEqual(['knightmarket/listings/a', 'knightmarket/listings/b']);
  });

  it('are deleted when an edit is refused', async () => {
    const { user } = await createUser();
    const { token: otherToken } = await createUser();
    const listing = await createListing(user);

    const res = await request(app)
      .put(`/api/listings/${listing._id}`)
      .set(auth(otherToken))
      .set('X-Test-Images', LISTING_IMG('intruder'))
      .send({ ...validBody, title: 'Mine now' });

    expect(res.status).toBe(403);
    await settle();
    expect(destroyed()).toEqual(['knightmarket/listings/intruder']);
  });

  it('are kept when the listing is created', async () => {
    const { token } = await createUser();
    const res = await request(app)
      .post('/api/listings')
      .set(auth(token))
      .set('X-Test-Images', LISTING_IMG('keep'))
      .send(validBody);

    expect(res.status).toBe(201);
    await settle();
    expect(destroyed()).toEqual([]);
  });
});

describe('PUT /api/listings/:id images', () => {
  const imagesOf = (n) => Array.from({ length: n }, (_, i) => LISTING_IMG(`old${i}`));

  it('refuses to take a listing past 10 images and deletes the new uploads', async () => {
    const { user, token } = await createUser();
    const listing = await createListing(user, { images: imagesOf(9) });

    const res = await request(app)
      .put(`/api/listings/${listing._id}`)
      .set(auth(token))
      .set('X-Test-Images', [LISTING_IMG('new1'), LISTING_IMG('new2')].join(','))
      .send(validBody);

    expect(res.status).toBe(400);
    expect((await Listing.findById(listing._id)).images).toHaveLength(9);
    await settle();
    expect(destroyed().sort()).toEqual(['knightmarket/listings/new1', 'knightmarket/listings/new2']);
  });

  it('adds images up to 10', async () => {
    const { user, token } = await createUser();
    const listing = await createListing(user, { images: imagesOf(8) });

    const res = await request(app)
      .put(`/api/listings/${listing._id}`)
      .set(auth(token))
      .set('X-Test-Images', [LISTING_IMG('new1'), LISTING_IMG('new2')].join(','))
      .send(validBody);

    expect(res.status).toBe(200);
    expect((await Listing.findById(listing._id)).images).toHaveLength(10);
    await settle();
    expect(destroyed()).toEqual([]);
  });
});

describe('POST /api/auth/me/avatar', () => {
  const upload = (token, url) =>
    request(app).post('/api/auth/me/avatar').set(auth(token)).set('X-Test-Images', url);

  it('deletes the previous avatar from Cloudinary', async () => {
    const { user, token } = await createUser({ avatarUrl: IMG('avatars', 'old') });
    const res = await upload(token, IMG('avatars', 'new'));

    expect(res.status).toBe(200);
    expect((await User.findById(user._id)).avatarUrl).toBe(IMG('avatars', 'new'));
    await settle();
    expect(destroyed()).toEqual(['knightmarket/avatars/old']);
  });

  it('deletes nothing on the first upload', async () => {
    const { token } = await createUser();
    expect((await upload(token, IMG('avatars', 'first'))).status).toBe(200);
    await settle();
    expect(destroyed()).toEqual([]);
  });

  it('allows 30 uploads an hour per user, then answers 429', async () => {
    const { token } = await createUser();
    for (let i = 0; i < 30; i++) {
      expect((await upload(token, IMG('avatars', `a${i}`))).status).toBe(200);
    }
    expect((await upload(token, IMG('avatars', 'one-too-many'))).status).toBe(429);

    // Another user is unaffected
    const { token: other } = await createUser();
    expect((await upload(other, IMG('avatars', 'other'))).status).toBe(200);
  });
});

describe('account emails per address', () => {
  it('forgot-password sends at most 3 emails per address in 15 minutes', async () => {
    await createUser({ email: 'victim@ucf.edu' });
    const forgot = (email) => request(app).post('/api/auth/forgot-password').send({ email });

    for (let i = 0; i < 3; i++) expect((await forgot('victim@ucf.edu')).status).toBe(200);
    // Case and spacing don't make it a different address
    expect((await forgot(' Victim@UCF.edu ')).status).toBe(429);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(3);

    await createUser({ email: 'someone-else@ucf.edu' });
    expect((await forgot('someone-else@ucf.edu')).status).toBe(200);
  });

  it('resend-verification sends at most 3 emails per address in 15 minutes', async () => {
    await createUser({ email: 'pending@ucf.edu', isEmailConfirmed: false });
    const resend = (email) => request(app).post('/api/auth/resend-verification').send({ email });

    for (let i = 0; i < 3; i++) expect((await resend('pending@ucf.edu')).status).toBe(200);
    expect((await resend('pending@ucf.edu')).status).toBe(429);
    expect(sendVerificationEmail).toHaveBeenCalledTimes(3);
  });
});

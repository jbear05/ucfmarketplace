/**
 * Limits that keep Cloudinary storage and Resend email from growing without
 * bound: uploads from failed requests are deleted, listings hold at most 10
 * images, a replaced avatar is deleted, uploads are rate limited per user and
 * account emails per address.
 */
const { EventEmitter } = require('events');
const request = require('supertest');
const { app } = require('../src/server');
const Listing = require('../src/models/Listing');
const User = require('../src/models/User');
const { cloudinary } = require('../src/config/cloudinary');
const { sendPasswordResetEmail, sendVerificationEmail } = require('../src/utils/email');
const { createUser, createListing, auth } = require('./helpers/factory');
const { guardUploads } = require('../src/middleware/uploads');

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

  it('are kept when the listing was saved but a later step failed', async () => {
    const { token } = await createUser();
    const populate = jest.spyOn(Listing.prototype, 'populate').mockRejectedValueOnce(new Error('database went away'));
    const res = await request(app)
      .post('/api/listings')
      .set(auth(token))
      .set('X-Test-Images', LISTING_IMG('saved'))
      .send(validBody);
    populate.mockRestore();

    expect(res.status).toBe(500);
    expect(await Listing.countDocuments()).toBe(1);
    await settle();
    expect(destroyed()).toEqual([]);
  });

  // The client can hang up after sending its images and before the handler
  // answers with an error; the images must still be deleted.
  describe('when the client hangs up first', () => {
    const [, discardUploadsOnError] = guardUploads(10);
    const exchange = () => {
      const req = { files: [{ path: LISTING_IMG('late') }] };
      const res = Object.assign(new EventEmitter(), { statusCode: 200, locals: {}, end: jest.fn() });
      discardUploadsOnError(req, res, () => {});
      res.emit('close');
      return res;
    };

    it('are deleted when the handler then answers with an error', async () => {
      const res = exchange();
      res.statusCode = 400;
      res.end();
      await settle();
      expect(destroyed()).toEqual(['knightmarket/listings/late']);
    });

    it('are kept when the handler then saves them', async () => {
      const res = exchange();
      res.end();
      await settle();
      expect(destroyed()).toEqual([]);
    });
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

  it('never deletes the new avatar once it is saved, even if the reply then fails', async () => {
    const { user: seller } = await createUser();
    const favorite = await createListing(seller);
    const { user, token } = await createUser({ avatarUrl: IMG('avatars', 'old'), favorites: [favorite._id] });
    // Loading the favorites for the reply fails after the avatar was saved
    const find = jest.spyOn(Listing, 'find').mockImplementationOnce(() => { throw new Error('database went away'); });
    const res = await upload(token, IMG('avatars', 'new'));
    find.mockRestore();

    expect(res.status).toBe(500);
    expect((await User.findById(user._id)).avatarUrl).toBe(IMG('avatars', 'new'));
    await settle();
    expect(destroyed()).not.toContain('knightmarket/avatars/new');
  });

  it('deletes nothing on the first upload', async () => {
    const { token } = await createUser();
    expect((await upload(token, IMG('avatars', 'first'))).status).toBe(200);
    await settle();
    expect(destroyed()).toEqual([]);
  });

  it('allows 100 images a day per user, then answers 429; edits without new photos use none of it', async () => {
    const { user, token } = await createUser();
    const listing = await createListing(user);
    // The mobile app sends every edit as multipart. Each reserves 10 and gives them back.
    for (let i = 0; i < 15; i++) {
      const res = await request(app).put(`/api/listings/${listing._id}`).set(auth(token)).field('title', `Edit ${i}`);
      expect(res.status).not.toBe(429);
    }

    // The budget is checked on multipart requests, the only kind that can carry files
    const multipart = (url) => upload(token, url).field('source', 'camera');
    for (let i = 0; i < 100; i++) {
      expect((await multipart(IMG('avatars', `a${i}`))).status).toBe(200);
    }
    expect((await multipart(IMG('avatars', 'one-too-many'))).status).toBe(429);

    // Another user is unaffected
    const { token: other } = await createUser();
    expect((await upload(other, IMG('avatars', 'other')).field('source', 'camera')).status).toBe(200);
  });
});

describe('daily image budget', () => {
  it('reserves before uploading, so requests running at the same time cannot overshoot it', async () => {
    const { token } = await createUser();
    const ten = Array.from({ length: 10 }, (_, i) => LISTING_IMG(`burst${i}`)).join(',');
    const statuses = await Promise.all(
      Array.from({ length: 11 }, () =>
        request(app).post('/api/listings').set(auth(token)).set('X-Test-Images', ten).field('title', 'Burst')
      )
    ).then((all) => all.map((res) => res.status));
    expect(statuses.filter((s) => s === 429)).toHaveLength(1);
  });

  // The budget middleware on its own, with requests that never get a response
  describe('for requests that never finish', () => {
    const [limitUploads, discardUploadsOnError] = guardUploads(10);
    const exchange = (userId, files) => {
      const req = { user: { _id: userId }, is: () => 'multipart/form-data', files, complete: true };
      const res = Object.assign(new EventEmitter(), {
        statusCode: 200, locals: {}, end: jest.fn(),
        status: jest.fn(function status(code) { this.statusCode = code; return this; }),
        json: jest.fn(),
      });
      const next = jest.fn();
      limitUploads(req, res, next);
      if (next.mock.calls.length > 0) discardUploadsOnError(req, res, () => {});
      return res;
    };

    it('counts a hung request at its full reservation', () => {
      for (let i = 0; i < 10; i++) expect(exchange('hung-user').statusCode).toBe(200);
      expect(exchange('hung-user').statusCode).toBe(429);
    });

    it('gives back what a finished request did not use', () => {
      for (let i = 0; i < 20; i++) {
        const res = exchange('small-user', [{ path: LISTING_IMG(`s${i}`) }]);
        expect(res.statusCode).toBe(200);
        res.end(); // stored 1 of the 10 it reserved
      }
      expect(exchange('small-user').statusCode).toBe(200);
    });
  });
});

describe('multipart limits', () => {
  it('answer 400, not 500, when a request goes over them', () => {
    const { MulterError } = require('multer');
    const { errorHandler } = require('../src/middleware/errorHandler');
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    jest.spyOn(console, 'error').mockImplementationOnce(() => {});
    errorHandler(new MulterError('LIMIT_PART_COUNT'), { method: 'POST', path: '/api/listings' }, res, () => {});
    expect(res.status).toHaveBeenCalledWith(400);
  });

  // The real multer setup (setup.js swaps it for a fake in every other test)
  const { uploadListingImages, uploadAvatar } = jest.requireActual('../src/config/cloudinary');

  it('cap files, text fields and their size so one request cannot fill memory', () => {
    expect(uploadListingImages.limits).toEqual(
      expect.objectContaining({ fileSize: 5 * 1024 * 1024, files: 10, fields: 20, fieldSize: 16 * 1024, parts: 30 })
    );
    expect(uploadAvatar.limits).toEqual(
      expect.objectContaining({ fileSize: 5 * 1024 * 1024, files: 1, fields: 20, fieldSize: 16 * 1024, parts: 21 })
    );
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

  it('counts +tag variants of an address as the same inbox', async () => {
    const forgot = (email) => request(app).post('/api/auth/forgot-password').send({ email });
    for (let i = 1; i <= 4; i++) await createUser({ email: `inbox+${i}@ucf.edu` });

    for (let i = 1; i <= 3; i++) expect((await forgot(`inbox+${i}@ucf.edu`)).status).toBe(200);
    expect((await forgot('inbox+4@ucf.edu')).status).toBe(429);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(3);
  });

  it('keys addresses by inbox: trimmed, lowercased, +tag dropped', () => {
    const { emailAddressKey } = require('../src/middleware/emailLimits');
    expect(emailAddressKey({ body: { email: ' Inbox+Spam@UCF.edu ' } })).toBe('inbox@ucf.edu');
    expect(emailAddressKey({ body: { email: 'inbox@knights.ucf.edu' } })).toBe('inbox@knights.ucf.edu');
  });

  describe('sign-ups', () => {
    // This limiter is skipped under NODE_ENV=test, so run as production here
    const env = process.env.NODE_ENV;
    beforeEach(() => { process.env.NODE_ENV = 'production'; });
    afterEach(() => { process.env.NODE_ENV = env; });

    const register = (email) =>
      request(app).post('/api/auth/register').send({ name: 'New Knight', email, password: 'password123', agreedToRules: true });

    it('allow 3 per inbox in 15 minutes, counting +tag variants together; failed sign-ups do not count', async () => {
      expect((await register('signup+1@ucf.edu')).status).toBe(201);
      expect((await register('signup+1@ucf.edu')).status).toBe(409); // duplicate, not counted
      expect((await register('signup+2@ucf.edu')).status).toBe(201);
      expect((await register('signup+3@ucf.edu')).status).toBe(201);
      expect((await register('signup+4@ucf.edu')).status).toBe(429);
      expect(sendVerificationEmail).toHaveBeenCalledTimes(3);
    });
  });

  it('resend-verification sends at most 3 emails per address in 15 minutes', async () => {
    await createUser({ email: 'pending@ucf.edu', isEmailConfirmed: false });
    const resend = (email) => request(app).post('/api/auth/resend-verification').send({ email });

    for (let i = 0; i < 3; i++) expect((await resend('pending@ucf.edu')).status).toBe(200);
    expect((await resend('pending@ucf.edu')).status).toBe(429);
    expect(sendVerificationEmail).toHaveBeenCalledTimes(3);
  });
});

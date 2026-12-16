const request = require('supertest');
const { app } = require('../src/server');
const User = require('../src/models/User');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../src/utils/email');
const { createUser, auth } = require('./helpers/factory');

const signup = (overrides = {}) =>
  request(app)
    .post('/api/auth/register')
    .send({
      name: 'Knight Student',
      email: 'student@knights.ucf.edu',
      password: 'password123',
      agreedToRules: true,
      ...overrides,
    });

describe('POST /api/auth/register', () => {
  it('creates an unconfirmed account and sends a verification email', async () => {
    const res = await signup();

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(sendVerificationEmail).toHaveBeenCalledTimes(1);

    const user = await User.findOne({ email: 'student@knights.ucf.edu' })
      .select('+passwordHash +isEmailConfirmed');
    expect(user.isEmailConfirmed).toBe(false);
    expect(user.isVerifiedStudent).toBe(true);
    expect(user.agreedToRulesAt).toBeInstanceOf(Date);
    expect(user.passwordHash).not.toBe('password123'); // stored hashed
  });

  it.each(['student@ucf.edu', 'student@knights.ucf.edu', 'Student@UCF.EDU'])(
    'accepts UCF address %s', async (email) => {
      const res = await signup({ email });
      expect(res.status).toBe(201);
    }
  );

  it.each(['student@gmail.com', 'student@fiu.edu', 'student@ucf.edu.evil.com', 'student@notucf.edu'])(
    'rejects non-UCF address %s', async (email) => {
      const res = await signup({ email });
      expect(res.status).toBe(400);
      expect(await User.countDocuments()).toBe(0);
    }
  );

  it('requires agreeing to the community rules', async () => {
    const res = await signup({ agreedToRules: false });
    expect(res.status).toBe(400);
    expect(res.body.errors).toContain('You must agree to the community rules');
  });

  it('rejects weak passwords', async () => {
    expect((await signup({ password: 'short1' })).status).toBe(400);
    expect((await signup({ password: 'nodigitshere' })).status).toBe(400);
  });

  it('rejects a duplicate email', async () => {
    await signup();
    const res = await signup();
    expect(res.status).toBe(409);
  });

  it('makes ADMIN_EMAIL an admin and nobody else', async () => {
    await signup({ email: 'admin@ucf.edu' });
    await signup({ email: 'other@ucf.edu', role: 'admin' }); // role in body is ignored
    expect((await User.findOne({ email: 'admin@ucf.edu' })).role).toBe('admin');
    expect((await User.findOne({ email: 'other@ucf.edu' })).role).toBe('user');
  });
});

describe('email verification', () => {
  it('confirms the account with the emailed token and returns a login token', async () => {
    await signup();
    const emailedToken = sendVerificationEmail.mock.calls[0][2];

    const res = await request(app)
      .get(`/api/auth/verify/${emailedToken}`)
      .set('Accept', 'application/json');

    expect(res.status).toBe(200);
    expect(res.body.data.token).toEqual(expect.any(String));
    expect(res.body.data.user.email).toBe('student@knights.ucf.edu');

    const user = await User.findOne({ email: 'student@knights.ucf.edu' })
      .select('+isEmailConfirmed +emailConfirmToken');
    expect(user.isEmailConfirmed).toBe(true);
    expect(user.emailConfirmToken).toBeUndefined();
  });

  it('only works once', async () => {
    await signup();
    const emailedToken = sendVerificationEmail.mock.calls[0][2];
    await request(app).get(`/api/auth/verify/${emailedToken}`).set('Accept', 'application/json');

    const again = await request(app)
      .get(`/api/auth/verify/${emailedToken}`)
      .set('Accept', 'application/json');
    expect(again.status).toBe(400);
  });

  it('renders an HTML page for browsers', async () => {
    await signup();
    const emailedToken = sendVerificationEmail.mock.calls[0][2];
    const res = await request(app).get(`/api/auth/verify/${emailedToken}`).set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.text).toContain('Email verified');
  });

  it('resend-verification issues a new token for unconfirmed accounts', async () => {
    await signup();
    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'student@knights.ucf.edu' });
    expect(res.status).toBe(200);
    expect(sendVerificationEmail).toHaveBeenCalledTimes(2);
    expect(sendVerificationEmail.mock.calls[1][2]).not.toBe(sendVerificationEmail.mock.calls[0][2]);
  });
});

describe('POST /api/auth/login', () => {
  const login = (email, password) =>
    request(app).post('/api/auth/login').send({ email, password });

  it('logs in a confirmed user and the token works on /me', async () => {
    const { user } = await createUser({ email: 'login@ucf.edu' });
    const res = await login('login@ucf.edu', 'password123');

    expect(res.status).toBe(200);
    expect(res.body.data.user._id).toBe(String(user._id));
    expect(res.body.data.user.passwordHash).toBeUndefined();

    const me = await request(app).get('/api/auth/me').set(auth(res.body.data.token));
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe('login@ucf.edu');
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await createUser({ email: 'login@ucf.edu' });
    const wrongPassword = await login('login@ucf.edu', 'wrongpass1');
    const unknownEmail  = await login('nobody@ucf.edu', 'password123');

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
  });

  it('blocks unconfirmed accounts', async () => {
    await createUser({ email: 'new@ucf.edu', isEmailConfirmed: false });
    const res = await login('new@ucf.edu', 'password123');
    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
  });

  it('blocks suspended accounts', async () => {
    await createUser({ email: 'banned@ucf.edu', isBlocked: true });
    expect((await login('banned@ucf.edu', 'password123')).status).toBe(403);
  });
});

describe('protected routes', () => {
  it('reject requests without a token', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
  });

  it('reject a forged token', async () => {
    const jwt = require('jsonwebtoken');
    const { user } = await createUser();
    const forged = jwt.sign({ id: user._id }, 'not-the-secret');
    expect((await request(app).get('/api/auth/me').set(auth(forged))).status).toBe(401);
  });

  it('reject an expired token', async () => {
    const jwt = require('jsonwebtoken');
    const { user } = await createUser();
    const expired = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: -10 });
    const res = await request(app).get('/api/auth/me').set(auth(expired));
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/expired/i);
  });

  it('reject a valid token once the account is suspended', async () => {
    const { user, token } = await createUser();
    await User.updateOne({ _id: user._id }, { isBlocked: true });
    expect((await request(app).get('/api/auth/me').set(auth(token))).status).toBe(403);
  });

  it('keep non-admins out of admin routes', async () => {
    const { token } = await createUser();
    expect((await request(app).get('/api/admin/stats').set(auth(token))).status).toBe(403);
  });
});

describe('password reset', () => {
  it('resets the password with the emailed token, once', async () => {
    await createUser({ email: 'forgot@ucf.edu' });

    const forgot = await request(app).post('/api/auth/forgot-password').send({ email: 'forgot@ucf.edu' });
    expect(forgot.status).toBe(200);
    const resetToken = sendPasswordResetEmail.mock.calls[0][2];

    const reset = await request(app)
      .post(`/api/auth/reset-password/${resetToken}`)
      .set('Accept', 'application/json')
      .send({ password: 'newpassword9' });
    expect(reset.status).toBe(200);

    const oldLogin = await request(app).post('/api/auth/login').send({ email: 'forgot@ucf.edu', password: 'password123' });
    const newLogin = await request(app).post('/api/auth/login').send({ email: 'forgot@ucf.edu', password: 'newpassword9' });
    expect(oldLogin.status).toBe(401);
    expect(newLogin.status).toBe(200);

    const reuse = await request(app)
      .post(`/api/auth/reset-password/${resetToken}`)
      .set('Accept', 'application/json')
      .send({ password: 'another1234' });
    expect(reuse.status).toBe(400);
  });

  it('does not reveal whether an email is registered', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@ucf.edu' });
    expect(res.status).toBe(200);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it('rejects an expired reset token', async () => {
    const { user } = await createUser();
    await User.updateOne({ _id: user._id }, {
      passwordResetToken: 'expired-token',
      passwordResetExpiry: new Date(Date.now() - 1000),
    });
    const res = await request(app)
      .post('/api/auth/reset-password/expired-token')
      .set('Accept', 'application/json')
      .send({ password: 'newpassword9' });
    expect(res.status).toBe(400);
  });

  // Regression test: the reset form used to put the URL token into the
  // page without escaping it.
  it('escapes the token in the reset form page (XSS)', async () => {
    const payload = '"><img src=x onerror=alert(1)>';
    const res = await request(app).get(`/api/auth/reset-password/${encodeURIComponent(payload)}`);
    expect(res.status).toBe(200);
    // Neither the tag nor the quote that breaks out of the attribute may appear raw
    expect(res.text).not.toContain('<img');
    expect(res.text).not.toContain('"><');
  });

  // Regression test: a token issued before a password reset used to keep working.
  it('invalidates existing login tokens after a password reset', async () => {
    const { token } = await createUser({ email: 'revoke@ucf.edu' });
    await request(app).post('/api/auth/forgot-password').send({ email: 'revoke@ucf.edu' });
    const resetToken = sendPasswordResetEmail.mock.calls[0][2];
    await request(app)
      .post(`/api/auth/reset-password/${resetToken}`)
      .set('Accept', 'application/json')
      .send({ password: 'newpassword9' });

    expect((await request(app).get('/api/auth/me').set(auth(token))).status).toBe(401);
  });
});

// A JSON array of addresses passes isEmail item by item and Mongoose turns it
// into $in, so without a type check a reset link for one account could be
// emailed to an extra address of the attacker's choosing.
describe('email must be a single address', () => {
  const pair = ['victim@ucf.edu', 'outsider@example.com'];

  it('forgot-password rejects an array and sends nothing', async () => {
    await createUser({ email: 'victim@ucf.edu' });
    const res = await request(app).post('/api/auth/forgot-password').send({ email: pair });
    expect(res.status).toBe(400);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it('resend-verification rejects an array and sends nothing', async () => {
    await createUser({ email: 'victim@ucf.edu', isEmailConfirmed: false });
    const res = await request(app).post('/api/auth/resend-verification').send({ email: pair });
    expect(res.status).toBe(400);
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('login rejects an array', async () => {
    await createUser({ email: 'victim@ucf.edu' });
    const res = await request(app).post('/api/auth/login').send({ email: pair, password: 'password123' });
    expect(res.status).toBe(400);
  });

  it('register rejects an array', async () => {
    const res = await signup({ email: ['new1@ucf.edu', 'new2@ucf.edu'] });
    expect(res.status).toBe(400);
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });
});

/**
 * Helpers to create users, listings and threads straight in the database,
 * so each test only goes through the API for the thing it is testing.
 */
const User    = require('../../src/models/User');
const Listing = require('../../src/models/Listing');
const Thread  = require('../../src/models/Thread');
const { generateToken } = require('../../src/middleware/auth');

let counter = 0;

const createUser = async (overrides = {}) => {
  counter += 1;
  const user = await User.create({
    name: `Test User ${counter}`,
    email: `user${counter}@knights.ucf.edu`,
    passwordHash: 'password123', // hashed by the pre-save hook
    isEmailConfirmed: true,
    isVerifiedStudent: true,
    agreedToRulesAt: new Date(),
    ...overrides,
  });
  return { user, token: generateToken(user._id) };
};

const createListing = async (owner, overrides = {}) =>
  Listing.create({
    owner: owner._id,
    title: 'Calculus textbook',
    description: 'Lightly used',
    price: 40,
    category: 'Textbooks',
    condition: 'Good',
    campus: 'Main Campus',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/knightmarket/listings/abc123.jpg'],
    ...overrides,
  });

const createThread = async (listing, buyer) =>
  Thread.create({
    listing: listing._id,
    participants: [buyer._id, listing.owner],
    listingSnapshot: {
      title: listing.title,
      mainImage: listing.images[0],
      price: listing.price,
      status: listing.status,
    },
  });

const auth = (token) => ({ Authorization: `Bearer ${token}` });

module.exports = { createUser, createListing, createThread, auth };

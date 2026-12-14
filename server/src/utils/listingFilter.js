/**
 * Builds the Mongo filter for browsing listings — shared by GET /api/listings
 * and the saved-search alert job so "matches your saved search" means exactly
 * what the user would see by applying the same filters in the app.
 */

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildListingFilter = ({
  category,
  condition,
  campus,
  minPrice,
  maxPrice,
  search,
  hideAiGenerated,
} = {}) => {
  // Only show active and pending to public
  const filter = { status: { $in: ['active', 'pending'] } };

  // Query params can arrive as objects (?category[$ne]=x) — only accept plain
  // strings so callers can't inject Mongo operators into the filter.
  if (typeof category  === 'string' && category)  filter.category  = category;
  if (typeof condition === 'string' && condition) filter.condition = condition;
  if (typeof campus    === 'string' && campus)    filter.campus    = campus;
  if (hideAiGenerated === true || hideAiGenerated === 'true') {
    filter.isAiGenerated = { $ne: true };
  }
  if (typeof search === 'string' && search) {
    const re = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ title: re }, { description: re }];
  }
  if (minPrice != null && minPrice !== '' || maxPrice != null && maxPrice !== '') {
    filter.price = {};
    if (minPrice != null && minPrice !== '') filter.price.$gte = parseFloat(minPrice);
    if (maxPrice != null && maxPrice !== '') filter.price.$lte = parseFloat(maxPrice);
  }

  return filter;
};

module.exports = { buildListingFilter };

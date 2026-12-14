jest.mock('../src/config/cloudinary', () => ({
  cloudinary: { uploader: { destroy: jest.fn().mockResolvedValue({ result: 'ok' }) } },
}));

const { cloudinary } = require('../src/config/cloudinary');
const { publicIdFromUrl, destroyImages } = require('../src/utils/cloudinaryAssets');

describe('publicIdFromUrl', () => {
  it('reads the folder path out of a versioned Cloudinary URL', () => {
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/v1712/knightmarket/listings/abc.jpg'))
      .toBe('knightmarket/listings/abc');
  });

  it('handles URLs with transformations and no version', () => {
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/c_fill,w_200/knightmarket/avatars/me.png'))
      .toBe('knightmarket/avatars/me');
  });

  it('ignores images that are not ours', () => {
    expect(publicIdFromUrl('https://images.unsplash.com/photo-1.jpg')).toBeNull();
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/v1/other/abc.jpg')).toBeNull();
    expect(publicIdFromUrl(null)).toBeNull();
  });
});

describe('destroyImages', () => {
  it('destroys each of our images once and skips the rest', async () => {
    const url = 'https://res.cloudinary.com/demo/image/upload/v1/knightmarket/listings/a.jpg';
    const n = await destroyImages([url, url, 'https://example.com/x.jpg']);
    expect(n).toBe(1);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('knightmarket/listings/a');
  });
});

const mongoose = require('mongoose');

const cmsStaticContentSchema = new mongoose.Schema({
  hero: {
    heading: { type: String, trim: true, maxlength: [150, 'Heading cannot exceed 150 characters'] },
    subheading: { type: String, trim: true, maxlength: [200, 'Subheading cannot exceed 200 characters'] },
    description: { type: String, trim: true, maxlength: [1000, 'Description cannot exceed 1000 characters'] },
    primaryButtonText: { type: String, trim: true, maxlength: [60, 'Button text cannot exceed 60 characters'] },
    primaryButtonLink: { type: String, trim: true, maxlength: [255, 'Link cannot exceed 255 characters'] },
    secondaryButtonText: { type: String, trim: true, maxlength: [60, 'Button text cannot exceed 60 characters'] },
    secondaryButtonLink: { type: String, trim: true, maxlength: [255, 'Link cannot exceed 255 characters'] },
    image: { type: String, maxlength: [2048, 'Image URL cannot exceed 2048 characters'] },
    status: { type: String, enum: ['published', 'draft'] }
  },
  general: {
    footerText: { type: String, trim: true, maxlength: [500, 'Footer text cannot exceed 500 characters'] },
    contactInformation: { type: String, trim: true, maxlength: [500, 'Contact info cannot exceed 500 characters'] },
    platformAddress: { type: String, trim: true, maxlength: [300, 'Address cannot exceed 300 characters'] },
    supportInformation: { type: String, trim: true, maxlength: [500, 'Support info cannot exceed 500 characters'] },
    copyrightText: { type: String, trim: true, maxlength: [200, 'Copyright text cannot exceed 200 characters'] },
    ctaText: { type: String, trim: true, maxlength: [200, 'CTA text cannot exceed 200 characters'] }
  }
});

module.exports = mongoose.model('CmsStaticContent', cmsStaticContentSchema);

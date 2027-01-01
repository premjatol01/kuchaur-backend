const mongoose = require('mongoose');
const { RESTAURANT_TYPES } = require('../constants/restaurantTypes');

const restaurantSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Restaurant name is required'],
    trim: true,
    maxlength: [120, 'Restaurant name cannot exceed 120 characters']
  },
  logo: {
    type: String,
    default: null,
    maxlength: [2048, 'Logo URL cannot exceed 2048 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [1000, 'Description cannot exceed 1000 characters']
  },
  phone: {
    type: String,
    trim: true,
    maxlength: [20, 'Phone number cannot exceed 20 characters']
  },
  email: {
    type: String,
    lowercase: true,
    trim: true,
    maxlength: [120, 'Email cannot exceed 120 characters']
  },
  websiteUrl: {
    type: String,
    trim: true,
    maxlength: [255, 'Website URL cannot exceed 255 characters']
  },
  admin: {
    name: {
      type: String,
      required: [true, 'Admin name is required'],
      trim: true,
      maxlength: [100, 'Admin name cannot exceed 100 characters']
    },
    email: {
      type: String,
      required: [true, 'Admin email is required'],
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      maxlength: [120, 'Admin email cannot exceed 120 characters']
    },
    phone: {
      type: String,
      required: [true, 'Admin phone is required'],
      trim: true,
      maxlength: [20, 'Admin phone cannot exceed 20 characters']
    },
    personalAddress: {
      line1: { type: String, trim: true, maxlength: [150, 'Address line 1 cannot exceed 150 characters'], default: '' },
      line2: { type: String, trim: true, maxlength: [150, 'Address line 2 cannot exceed 150 characters'], default: '' },
      area: { type: String, trim: true, maxlength: [100, 'Area cannot exceed 100 characters'], default: '' },
      landmark: { type: String, trim: true, maxlength: [100, 'Landmark cannot exceed 100 characters'], default: '' },
      city: { type: String, trim: true, maxlength: [80, 'City cannot exceed 80 characters'], default: '' },
      state: { type: String, trim: true, maxlength: [80, 'State cannot exceed 80 characters'], default: '' },
      country: { type: String, trim: true, maxlength: [80, 'Country cannot exceed 80 characters'], default: 'India' },
      pincode: { type: String, trim: true, maxlength: [10, 'Pincode cannot exceed 10 characters'], default: '' }
    }
  },
  address: {
    fullAddress: { type: String, trim: true, maxlength: [300, 'Full address cannot exceed 300 characters'] },
    city: { type: String, required: [true, 'City is required'], trim: true, maxlength: [80, 'City cannot exceed 80 characters'] },
    state: { type: String, trim: true, maxlength: [80, 'State cannot exceed 80 characters'] },
    country: { type: String, trim: true, maxlength: [80, 'Country cannot exceed 80 characters'], default: 'India' },
    pincode: { type: String, trim: true, maxlength: [10, 'Pincode cannot exceed 10 characters'] }
  },
  subscription: {
    packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package' },
    packageName: { type: String, trim: true, maxlength: [100, 'Package name cannot exceed 100 characters'] },
    duration: { type: String, trim: true, maxlength: [50, 'Duration cannot exceed 50 characters'] },
    durationDisplay: { type: String, trim: true, maxlength: [50, 'Duration display cannot exceed 50 characters'] },
    price: { type: Number, min: [0, 'Subscription price cannot be negative'], max: [100000000, 'Subscription price cannot exceed 100,000,000'] },
    status: {
      type: String,
      enum: {
        values: ['active', 'expired', 'pending', 'cancelled', 'expiring', 'scheduled'],
        message: 'Invalid subscription status'
      },
      default: 'pending'
    },
    startDate: { type: Date },
    endDate: { type: Date },
    graceUntil: { type: Date, default: null },
    // The modules and table limit this restaurant bought. A later plan edit does not change them.
    terms: {
      version: { type: Number },
      features: { type: [String], default: undefined },
      maxTables: { type: Number }
    },
    paidValue: { type: Number },
    cancelAtEnd: { type: Boolean, default: false },
    lastInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' }
  },
  hasUsedFreeTrial: { type: Boolean, default: false },
  trialUsedAt: { type: Date, default: null },
  hasPaidHistory: { type: Boolean, default: false },
  firstPaidAt: { type: Date, default: null },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },

  // Extended Profile Fields
  tagline: { type: String, trim: true, maxlength: [150, 'Tagline cannot exceed 150 characters'] },
  shortDescription: { type: String, trim: true, maxlength: [300, 'Short description cannot exceed 300 characters'] },
  fullDescription: { type: String, trim: true, maxlength: [3000, 'Full description cannot exceed 3000 characters'] },
  restaurantType: {
    type: String,
    enum: {
      values: RESTAURANT_TYPES,
      message: '{VALUE} is not a valid restaurant type'
    },
    set: (v) => (v === '' ? undefined : v)
  },
  cuisineTypes: [{ type: String, trim: true, maxlength: [50, 'Cuisine type cannot exceed 50 characters'] }],
  establishmentYear: {
    type: Number,
    min: [1800, 'Establishment year must be after 1800'],
    max: [2100, 'Establishment year cannot exceed 2100']
  },
  coverImage: { type: String, maxlength: [2048, 'Cover image URL cannot exceed 2048 characters'] },
  floorSections: {
    type: [String],
    default: ['Main Hall', 'AC Dining', 'Balcony', 'Outdoor', 'Rooftop', 'Lounge']
  },

  contact: {
    primaryPhone: { type: String, trim: true, maxlength: [20, 'Primary phone cannot exceed 20 characters'] },
    alternatePhone: { type: String, trim: true, maxlength: [20, 'Alternate phone cannot exceed 20 characters'] },
    email: { type: String, trim: true, lowercase: true, maxlength: [120, 'Email cannot exceed 120 characters'] },
    alternateEmail: { type: String, trim: true, lowercase: true, maxlength: [120, 'Alternate email cannot exceed 120 characters'] },
    whatsapp: { type: String, trim: true, maxlength: [20, 'WhatsApp number cannot exceed 20 characters'] },
    supportPhone: { type: String, trim: true, maxlength: [20, 'Support phone cannot exceed 20 characters'] }
  },

  detailedAddress: {
    line1: { type: String, trim: true, maxlength: [150, 'Line 1 cannot exceed 150 characters'] },
    line2: { type: String, trim: true, maxlength: [150, 'Line 2 cannot exceed 150 characters'] },
    area: { type: String, trim: true, maxlength: [100, 'Area cannot exceed 100 characters'] },
    city: { type: String, trim: true, maxlength: [80, 'City cannot exceed 80 characters'] },
    state: { type: String, trim: true, maxlength: [80, 'State cannot exceed 80 characters'] },
    country: { type: String, trim: true, maxlength: [80, 'Country cannot exceed 80 characters'], default: 'India' },
    pincode: { type: String, trim: true, maxlength: [10, 'Pincode cannot exceed 10 characters'] },
    landmark: { type: String, trim: true, maxlength: [100, 'Landmark cannot exceed 100 characters'] }
  },

  businessHours: [{
    day: { type: String, enum: ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'] },
    isOpen: Boolean,
    slots: [{ open: String, close: String }]
  }],

  socialLinks: {
    instagram: { type: String, trim: true, maxlength: [255, 'Instagram link cannot exceed 255 characters'] },
    facebook: { type: String, trim: true, maxlength: [255, 'Facebook link cannot exceed 255 characters'] },
    youtube: { type: String, trim: true, maxlength: [255, 'YouTube link cannot exceed 255 characters'] },
    twitter: { type: String, trim: true, maxlength: [255, 'Twitter link cannot exceed 255 characters'] },
    whatsapp: { type: String, trim: true, maxlength: [255, 'WhatsApp link cannot exceed 255 characters'] },
    other: { type: String, trim: true, maxlength: [255, 'Other link cannot exceed 255 characters'] }
  },

  website: {
    subdomain: { type: String, trim: true, lowercase: true, maxlength: [63, 'Subdomain cannot exceed 63 characters'] },
    status: { type: String, enum: ['published', 'draft', 'inactive'] },
    url: { type: String, trim: true, maxlength: [255, 'URL cannot exceed 255 characters'] }
  },

  googleReviewLink: { type: String, trim: true, maxlength: [2048, 'Google review link cannot exceed 2048 characters'] },

  settings: {
    isActive: { type: Boolean, default: true },
    acceptOrders: { type: Boolean, default: true },
    showOnPublicWebsite: { type: Boolean, default: false }
  },

  gstSettings: {
    enabled: { type: Boolean, default: false },
    percentage: { type: Number, default: 5, min: [0, 'GST percentage cannot be negative'], max: [100, 'GST percentage cannot exceed 100%'] },
    gstNumber: { type: String, trim: true, maxlength: [25, 'GST number cannot exceed 25 characters'], default: '' },
    chargeType: { type: String, enum: ['exclusive', 'inclusive'], default: 'exclusive' },
    // 'regular' charges CGST and SGST. 'composition' may not charge tax and gives a bill of supply.
    scheme: { type: String, enum: ['regular', 'composition'], default: 'regular' }
  },

  masterMenuSelection: {
    categoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'MasterCategory' }],
    itemIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'MasterItem' }]
  },

  portalSettings: {
    waiterRequest: {
      enabled: { type: Boolean, default: true },
      cooldownMinutes: { type: Number, default: 2, min: [0, 'Cooldown cannot be negative'], max: [60, 'Cooldown cannot exceed 60 minutes'] },
      instructionsText: { type: String, trim: true, maxlength: [300, 'Instructions cannot exceed 300 characters'], default: 'A service captain has been notified and is heading to your table.' },
      options: [{
        id: { type: String },
        label: { type: String, trim: true, maxlength: [100, 'Option label cannot exceed 100 characters'] }
      }]
    },
    offers: {
      enabled: { type: Boolean, default: true },
      title: { type: String, trim: true, maxlength: [150, 'Title cannot exceed 150 characters'], default: 'Special Table Offers & Promos' },
      subtitle: { type: String, trim: true, maxlength: [200, 'Subtitle cannot exceed 200 characters'], default: 'Applicable directly to your dine-in table order at checkout' },
      bannerAnnouncement: { type: String, trim: true, maxlength: [300, 'Announcement cannot exceed 300 characters'], default: 'Show active coupon code to your server or apply directly in table session' }
    },
    wifiSharing: {
      enabled: { type: Boolean, default: false },
      ssid: { type: String, trim: true, maxlength: [50, 'Wi-Fi SSID cannot exceed 50 characters'], default: '' },
      password: { type: String, trim: true, maxlength: [64, 'Wi-Fi password cannot exceed 64 characters'], default: '' },
      security: { type: String, default: 'WPA2' }
    },
    followCampaign: {
      enabled: { type: Boolean, default: false },
      title: { type: String, trim: true, maxlength: [150, 'Campaign title cannot exceed 150 characters'], default: 'Follow Us & Win' },
      description: { type: String, trim: true, maxlength: [500, 'Campaign description cannot exceed 500 characters'], default: 'Follow our official Instagram page and show your server for a sweet treat!' }
    },
    operations: {
      acceptOrders: { type: Boolean, default: true },
      isActive: { type: Boolean, default: true },
      enableCart: { type: Boolean, default: true },
      enableFloatingCart: { type: Boolean, default: true },
      enableGames: { type: Boolean, default: true },
      geofencing: {
        enabled: { type: Boolean, default: false },
        radiusMeters: { type: Number, default: 100, min: [10, 'Radius must be at least 10 meters'], max: [50000, 'Radius cannot exceed 50,000 meters'] }
      },
      sessionEndRedirect: {
        target: { type: String, enum: ['website', 'google_review'], default: 'website' },
        googleReviewUrl: { type: String, trim: true, maxlength: [2048, 'URL cannot exceed 2048 characters'], default: '' }
      }
    },
    tableGames: {
      enabled: { type: Boolean, default: true },
      trivia: {
        enabled: { type: Boolean, default: true },
        title: { type: String, trim: true, maxlength: [100, 'Title cannot exceed 100 characters'], default: "Foodie Trivia Showdown" },
        tagline: { type: String, trim: true, maxlength: [150, 'Tagline cannot exceed 150 characters'], default: "Test culinary trivia with table mates" },
        status: { type: String, default: "Active" },
        timerSeconds: { type: Number, default: 15, min: [5, 'Timer must be at least 5 seconds'], max: [120, 'Timer cannot exceed 120 seconds'] },
        questions: [{
          id: { type: String },
          question: { type: String, trim: true, maxlength: [300, 'Question cannot exceed 300 characters'] },
          options: [{ type: String, trim: true, maxlength: [100, 'Option cannot exceed 100 characters'] }],
          correctIndex: { type: Number, min: 0, max: 10 },
          explanation: { type: String, trim: true, maxlength: [300, 'Explanation cannot exceed 300 characters'] }
        }]
      },
      dareSpin: {
        enabled: { type: Boolean, default: true },
        title: { type: String, trim: true, maxlength: [100, 'Title cannot exceed 100 characters'], default: "Table Dare & Spin" },
        tagline: { type: String, trim: true, maxlength: [150, 'Tagline cannot exceed 150 characters'], default: "Spin the wheel for fun dinner challenges" },
        status: { type: String, default: "Active" },
        dares: [{
          id: { type: String },
          text: { type: String, trim: true, maxlength: [200, 'Dare text cannot exceed 200 characters'] },
          color: { type: String, trim: true, maxlength: [20, 'Color cannot exceed 20 characters'] }
        }]
      },
      ticTacToe: {
        enabled: { type: Boolean, default: true },
        title: { type: String, trim: true, maxlength: [100, 'Title cannot exceed 100 characters'], default: "Table Tic-Tac-Toe" },
        tagline: { type: String, trim: true, maxlength: [150, 'Tagline cannot exceed 150 characters'], default: "Quick matches while waiting for your order" },
        status: { type: String, default: "Active" },
        mode: { type: String, default: "pvp" }
      }
    }
  }
}, { timestamps: true });

module.exports = mongoose.model('Restaurant', restaurantSchema);

// AquaBest landing media and station configuration.

import aquaBestLogo from '../../assets/AquaBest logo.png';
import scene01Video from '../../assets/LandingPage/1.mp4';
import scene02Video from '../../assets/LandingPage/2.mp4';
import scene01Poster from '../../assets/LandingPage/1-poster.webp';
import scene02Poster from '../../assets/LandingPage/2-poster.webp';
import scene03Image from '../../assets/LandingPage/3.png';
import scene04Image from '../../assets/LandingPage/4.png';
import scene05Image from '../../assets/LandingPage/5.png';
import scene06Image from '../../assets/LandingPage/6.png';
import scene07Image from '../../assets/LandingPage/7.png';
import scene08ExteriorImage from '../../assets/LandingPage/8.1.png';
import scene08InteriorImage from '../../assets/LandingPage/8.2.png';
import scene09Image from '../../assets/LandingPage/9.png';

export const LANDING_BRAND_LOGO = aquaBestLogo;

export const LANDING_SCENE_ASSETS = Object.freeze({
  scene01: {
    id: 'scene-01',
    number: '01',
    title: 'The Beginning: The Water Journey',
    type: 'video',
    sourcePath: 'src/assets/LandingPage/1.mp4',
    src: scene01Video,
    poster: scene01Poster,
    alt: 'AquaBest water journey opening cinematic animation',
    aspectRatio: '16 / 9'
  },
  scene02: {
    id: 'scene-02',
    number: '02',
    title: 'The AquaBest Transformation',
    type: 'video',
    sourcePath: 'src/assets/LandingPage/2.mp4',
    src: scene02Video,
    poster: scene02Poster,
    alt: 'AquaBest transformation animation introducing the AquaBest identity',
    aspectRatio: '16 / 9'
  },
  scene03: {
    id: 'scene-03',
    number: '03',
    title: 'About Us: The People Behind AquaBest',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/3.png',
    src: scene03Image,
    alt: 'AquaBest station attendant inspecting containers inside the refilling station',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  },
  scene04: {
    id: 'scene-04',
    number: '04',
    title: 'Our Water Process',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/4.png',
    src: scene04Image,
    alt: 'AquaBest staff operating water refilling and preparation equipment',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  },
  scene05: {
    id: 'scene-05',
    number: '05',
    title: 'Our Services: From AquaBest to Your Home',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/5.png',
    src: scene05Image,
    alt: 'AquaBest delivery rider handing a 5-gallon water container to a resident at their doorstep',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  },
  scene06: {
    id: 'scene-06',
    number: '06',
    title: 'Our Products',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/6.png',
    src: scene06Image,
    alt: 'AquaBest water containers including 5-gallon jugs and bottled water sizes',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  },
  scene07: {
    id: 'scene-07',
    number: '07',
    title: 'Everyday Moments',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/7.png',
    src: scene07Image,
    alt: 'Family sharing fresh drinking water together at their dining table with an AquaBest container',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  },
  scene08Exterior: {
    id: 'scene-08-1',
    number: '08.1',
    label: 'Exterior / Building Location',
    title: 'Milan Residenze Fairview Exterior',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/8.1.png',
    src: scene08ExteriorImage,
    alt: 'Milan Residenze Fairview building exterior along Quirino Highway',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  },
  scene08Interior: {
    id: 'scene-08-2',
    number: '08.2',
    label: 'Inside the Building / Basement BM-05',
    title: 'Basement BM-05 Station Interior',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/8.2.png',
    src: scene08InteriorImage,
    alt: 'AquaBest Milan Residenze Fairview storefront inside Basement BM-05',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  },
  scene09: {
    id: 'scene-09',
    number: '09',
    title: 'Final Brand Reveal',
    type: 'image',
    sourcePath: 'src/assets/LandingPage/9.png',
    src: scene09Image,
    alt: 'AquaBest water drop mascot beside an AquaBest 5-gallon container',
    width: 2752,
    height: 1536,
    aspectRatio: '16 / 9'
  }
});

export const LANDING_NAV_ITEMS = Object.freeze([
  { id: 'home', label: 'Home' },
  { id: 'about-us', label: 'About Us' },
  { id: 'water-process', label: 'Water Process' },
  { id: 'services', label: 'Services' },
  { id: 'products', label: 'Products' },
  { id: 'water-tips', label: 'Water Tips' },
  { id: 'contact-location', label: 'Contact & Location' }
]);

// Verified business data already present in the AquaBest repository (zero invented claims).
export const VERIFIED_STATION_INFO = Object.freeze({
  brandName: 'AquaBest Water Refilling Station',
  branchName: 'AquaBest — Milan Residenze Fairview',
  unitLocation: 'Basement BM-05, Milan Residenze Fairview',
  fullAddress: 'Basement BM-05, Milan Residenze Fairview, 628 Quirino Highway cor. Maligaya Drive, Fairview, Quezon City, 1118 Metro Manila',
  phoneDisplay: '0999-454-4981',
  phoneHref: 'tel:09994544981',
  deliveryWindows: 'Morning (9 AM–12 PM) and Afternoon (1 PM–5 PM)',
  paymentMethods: 'Cash, GCash, BPI, and BDO',
  // Set official URL here once confirmed by station management (null prevents broken/fabricated links)
  facebookUrl: null,
  facebookPlaceholderLabel: 'Official Facebook Page (Add verified link in landingAssets.js)'
});

// Verified About Us content blocks for AquaBest Milan Residenze Fairview
export const ABOUT_US_CONTENT = Object.freeze([
  {
    key: 'who-we-are',
    title: 'Who We Are',
    body: 'AquaBest Milan Residenze Fairview is a neighborhood water refilling station situated at Basement BM-05, Milan Residenze Fairview along Quirino Highway, Quezon City — serving condominium residents, nearby homes, and commercial offices in Fairview.'
  },
  {
    key: 'our-story',
    title: 'Our Story',
    body: 'Founded to give Milan Residenze and nearby Fairview households dependable access to clean, freshly refilled drinking water, AquaBest grew from a local basement station counter into a community-trusted partner for daily refills, Collect & Return container care, and scheduled doorstep deliveries.'
  },
  {
    key: 'our-mission',
    title: 'Our Mission',
    body: 'To deliver safe, great-tasting purified, mineral, and alkaline drinking water every day through strict container sanitation, transparent pricing, accurate gallon tracking, and courteous neighborhood service.'
  },
  {
    key: 'our-vision',
    title: 'Our Vision',
    body: 'To be the most trusted and convenient community water refilling station in Fairview — combining hygienic water preparation with reliable digital ordering and container care for every home and business.'
  },
  {
    key: 'what-makes-different',
    title: 'What Makes AquaBest Different',
    body: 'We pair local station counter care with organized digital tracking: Gallon Label / Unit Tagging (e.g., T9-111) so your exact containers return to you, transparent Refill Only and Refill + Bottle pricing, clear delivery windows, and downloadable digital receipts.'
  }
]);

// Confirmed water handling & preparation workflow grounded strictly in existing system operations
export const CONFIRMED_WATER_PROCESS_STEPS = Object.freeze([
  {
    step: '01',
    title: 'Container Intake & Label Tagging',
    summary: 'Customer-owned gallons are received at the counter or picked up via Collect & Return with your Unit / Gallon Tag (e.g., T9-111) recorded on the station ticket.'
  },
  {
    step: '02',
    title: 'Container Cleaning & Sanitation',
    summary: 'Reusable 5-gallon containers are checked for condition and cleaned and sanitized before filling so every refill starts with a clean vessel.'
  },
  {
    step: '03',
    title: 'Multi-Stage Purification & Preparation',
    summary: 'Drinking water is prepared through the station’s multi-stage purification system for Purified, Mineral, and Alkaline water options.'
  },
  {
    step: '04',
    title: 'Hygienic Sealing & Quality Checking',
    summary: 'Filled containers are sealed with hygienic caps and supported by routine station quality monitoring and regular DOH testing referenced in the station portal.'
  },
  {
    step: '05',
    title: 'Order Verification & Dispatch Readiness',
    summary: 'Station staff verify item counts, water type, and unit tags before releasing each order for counter pickup or scheduled delivery.'
  }
]);

// Factual, responsible everyday water handling tips (no medical claims, grounded in existing CustomerWeb tips)
export const FACTUAL_WATER_TIPS = Object.freeze([
  {
    code: 'TIP 01',
    title: 'Cool, Shaded Container Storage',
    body: 'Store 5-gallon water containers in a cool, clean, shaded indoor area away from direct sunlight and heat sources.'
  },
  {
    code: 'TIP 02',
    title: 'Keep Reusable Containers Clean',
    body: 'Wash reusable 5-gallon containers regularly and keep hygienic caps tightly sealed between refills.'
  },
  {
    code: 'TIP 03',
    title: 'Clean Dispenser Spigots Regularly',
    body: 'Sanitize water dispenser spigots and drip trays every 2 to 4 weeks to keep every pour clean and fresh.'
  },
  {
    code: 'TIP 04',
    title: 'Label Your Personal Gallons',
    body: 'Add your tower and unit tag (such as T9-111) so station riders always return your exact containers on Collect & Return orders.'
  },
  {
    code: 'TIP 05',
    title: 'Keep Water Within Reach',
    body: 'Keep clean drinking water easily accessible at home or at your desk throughout the day as a simple everyday hydration habit.'
  },
  {
    code: 'TIP 06',
    title: 'Schedule Ahead on Busy Days',
    body: 'Book your refill a day ahead before weekends or select Collect & Return so your household stays stocked smoothly.'
  }
]);

import { createPlugin } from '@/utils';

import style from './style.css?inline';

// Stitch design logo: emerald circle with sound bars
const LOGO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
      '<circle cx="16" cy="16" r="16" fill="#1ED760"/>' +
      '<g fill="#0A0A0A"><rect x="8" y="13" width="2.4" height="6" rx="1.2"/>' +
      '<rect x="11.9" y="9" width="2.4" height="14" rx="1.2"/><rect x="15.8" y="11" width="2.4" height="10" rx="1.2"/>' +
      '<rect x="19.7" y="7.5" width="2.4" height="17" rx="1.2"/><rect x="23.6" y="12.5" width="2.4" height="7" rx="1.2"/></g></svg>',
  );

const FONTS =
  'https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Red+Hat+Text:wght@500;700&family=Source+Code+Pro&display=swap';

export default createPlugin({
  name: () => 'Zolify Theme',
  description: () =>
    'Zolify design: dark panels, emerald accents and the Zolify logo.',
  restartNeeded: false,
  config: { enabled: true },
  renderer: {
    styleSheet: null as CSSStyleSheet | null,
    timer: 0 as ReturnType<typeof setInterval> | 0,

    async start() {
      this.styleSheet = new CSSStyleSheet();
      await this.styleSheet.replace(style);
      if (!document.getElementById('zolify-fonts')) {
        const link = document.createElement('link');
        link.id = 'zolify-fonts';
        link.rel = 'stylesheet';
        link.href = FONTS;
        document.head.append(link);
      }
      document.adoptedStyleSheets = [
        ...document.adoptedStyleSheets,
        this.styleSheet,
      ];
      // YouTube re-renders the nav bar, so keep the logo in place
      this.timer = setInterval(() => {
        const logo = document.querySelector(
          'ytmusic-nav-bar a.ytmusic-logo, ytmusic-nav-bar #left-content a',
        );
        if (logo && !logo.querySelector('.zolify-logo')) {
          const z = document.createElement('span');
          z.className = 'zolify-logo';
          const img = document.createElement('img');
          img.src = LOGO;
          z.append(img, 'Zolify');
          logo.append(z);
        }
      }, 1000);
    },
    async stop() {
      clearInterval(this.timer);
      document.querySelectorAll('.zolify-logo').forEach((e) => e.remove());
      await this.styleSheet?.replace('');
    },
  },
});

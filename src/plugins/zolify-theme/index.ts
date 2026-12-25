import { createPlugin } from '@/utils';

import style from './style.css?inline';

const LOGO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="6 18 88 76">' +
      '<path d="M20 62V52a30 30 0 0 1 60 0v10" stroke="#1DB954" stroke-width="9" fill="none" stroke-linecap="round"/>' +
      '<rect x="11" y="56" width="20" height="32" rx="8" fill="#1DB954"/><rect x="69" y="56" width="20" height="32" rx="8" fill="#1DB954"/>' +
      '<path d="M42 50 62 62 42 74z" fill="#fff"/></svg>',
  );

export default createPlugin({
  name: () => 'Zolify Theme',
  description: () => 'Spotify-style green and black look with the Zolify logo.',
  restartNeeded: false,
  config: { enabled: true },
  renderer: {
    styleSheet: null as CSSStyleSheet | null,
    timer: 0 as ReturnType<typeof setInterval> | 0,

    async start() {
      this.styleSheet = new CSSStyleSheet();
      await this.styleSheet.replace(style);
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

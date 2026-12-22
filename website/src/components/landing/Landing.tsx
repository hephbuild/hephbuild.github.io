import { useRef } from 'react';
import { Nav } from './Nav';
import { Hero } from './Hero';
import {
  More, Promises, Questions, Story, Toolchain,
} from './Sections';
import { Footer } from './Footer';
import { useNearbyCrosses } from './Blueprint';
import './landing.css';

/**
 * The heph marketing landing page: full-width bands, blue at both ends. The
 * `.heph-landing` marker class lets custom.css hide Docusaurus' default navbar
 * and footer on this route, since the page brings its own.
 */
export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  useNearbyCrosses(root);
  return (
    <div className="heph-landing" ref={root}>
      <Nav />
      <main>
        <Hero />
        <Story />
        <Promises />
        <Toolchain />
        <More />
        <Questions />
      </main>
      <Footer />
    </div>
  );
}

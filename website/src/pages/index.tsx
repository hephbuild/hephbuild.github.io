import type { ReactNode } from 'react';
import Layout from '@theme/Layout';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { Landing } from '../components/landing';

export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  return (
    <Layout
      title={siteConfig.title}
      description="heph is the runtime for your repo: one way for people, agents and CI to run everything."
    >
      <Landing />
    </Layout>
  );
}

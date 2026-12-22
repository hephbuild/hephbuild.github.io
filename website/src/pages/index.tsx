import type { ReactNode } from 'react';
import Layout from '@theme/Layout';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { Landing } from '../components/landing';

export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  return (
    <Layout
      title={siteConfig.title}
      description="heph is the runtime for your repo: the same commands and the same tools for people, agents and CI."
    >
      <Landing />
    </Layout>
  );
}

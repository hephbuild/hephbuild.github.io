import type { ReactNode } from 'react';
import OriginalLink from '@theme-original/DocSidebarItem/Link';
import type { Props } from '@theme/DocSidebarItem/Link';
import RequestLanguage from '../../../components/request-language';

/** A sidebar link with `customProps.dialog` opens that dialog instead. */
export default function DocSidebarItemLink(props: Props): ReactNode {
  const { item } = props;
  if (item.customProps?.dialog === 'request-language') {
    return <RequestLanguage label={item.label} issuesUrl={item.href} />;
  }
  return <OriginalLink {...props} />;
}

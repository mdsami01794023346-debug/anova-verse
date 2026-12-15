import React, { useEffect, useState } from 'react';
import { RealLoaderOverlay } from './RealLoaderOverlay';

/**
 * Full-page real document/resource preloader.
 * Shows ONLY while document.readyState !== 'complete' and hides immediately
 * on the genuine window 'load' event (zero setTimeout or artificial delays).
 */
export function PagePreloader() {
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.readyState !== 'complete';
  });

  useEffect(() => {
    // Remove static HTML preloader once React takes over to avoid duplicate overlays
    const staticEl = document.getElementById('real-page-preloader');
    if (staticEl) {
      staticEl.remove();
    }

    if (document.readyState === 'complete') {
      setIsLoading(false);
      return;
    }

    const handleWindowLoad = () => {
      setIsLoading(false);
    };

    window.addEventListener('load', handleWindowLoad, { once: true });
    return () => {
      window.removeEventListener('load', handleWindowLoad);
    };
  }, []);

  if (!isLoading) return null;

  return <RealLoaderOverlay fullScreen interactive testId="page-preloader" />;
}

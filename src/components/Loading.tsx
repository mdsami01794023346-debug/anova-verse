// @ts-nocheck
import React from 'react';
import { RealLoaderOverlay } from './RealLoaderOverlay';

export function Loading() {
  return <RealLoaderOverlay fullScreen interactive testId="loading-screen" />;
}

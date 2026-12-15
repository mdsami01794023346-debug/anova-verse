// @ts-nocheck
import React from 'react';
import { RealLoaderOverlay } from './RealLoaderOverlay';

export function HeroBannerSkeleton() {
  return (
    <div className="relative w-full h-[45vh] md:h-[55vh] flex items-center justify-center">
      <RealLoaderOverlay variant="inline" size="lg" testId="hero-banner-loader" />
    </div>
  );
}

export function AutoSliderSkeleton() {
  return (
    <div className="py-6 flex items-center justify-center min-h-[12rem]">
      <RealLoaderOverlay variant="inline" size="md" testId="auto-slider-loader" />
    </div>
  );
}

export function Top10RankedSkeleton() {
  return (
    <div className="py-6 flex items-center justify-center min-h-[12rem]">
      <RealLoaderOverlay variant="inline" size="md" testId="top10-loader" />
    </div>
  );
}

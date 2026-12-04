/**
 * PhotoFrame (COMPONENTS 2.23, design spec 01 section 3.3): one picture in a plain frame. Drawn with React Native's
 * Image (the spec names expo-image, which is not a dependency; adding one is its own review). While a screen must be
 * blank for the app switcher (NS-01-R13) it draws an opaque box instead of the picture, at once, with no animation.
 * The accessible name is the parent's own typed words, or the fixed phrase (NS-01-R9); never a description of what is
 * in the picture (the app writes none).
 */
import { useState } from 'react';
import { Image, View, type DimensionValue } from 'react-native';
import { tokens } from '@scribe/design-tokens';
import { useTheme } from '@/lib/a11y';
import { usePictureCovered } from '@/lib/photos/hooks';

export interface PhotoFrameProps {
  uri: string;
  label: string;
  width?: DimensionValue;
  height?: DimensionValue;
  maxHeight?: number;
  aspectRatio?: number;
  /** The frame's corner: `md` on the letter page, `sm` on a lens thumbnail (B-S04). */
  radius?: 'sm' | 'md';
  /** 'contain' shows the whole picture inside the box, uncropped (NS-01-R42); the default fills it. */
  fit?: 'cover' | 'contain';
  /** The file is gone: the caller draws its own "not on this phone any more" box. */
  onMissing?: () => void;
  /** The file is being made (a picture's smaller copy, NS-37-R3): the blank box shows until the caller draws the frame again. */
  waiting?: boolean;
  testID?: string;
}

export function PhotoFrame({ uri, label, width, height, maxHeight, aspectRatio, radius = 'md', fit = 'cover', onMissing, waiting = false, testID }: PhotoFrameProps) {
  const { c } = useTheme();
  const covered = usePictureCovered();
  const [failed, setFailed] = useState(false);
  const box = { width, height, maxHeight, aspectRatio, borderRadius: tokens.radius[radius], borderWidth: tokens.stroke.control, borderColor: c.mediaFrame, backgroundColor: c.surface, overflow: 'hidden' as const };
  if (covered || failed || waiting) return <View style={box} testID={testID ? `${testID}.blank` : undefined} accessible accessibilityIgnoresInvertColors accessibilityRole="image" accessibilityLabel={label} />;
  return (
    <View style={box} testID={testID}>
      <Image
        source={{ uri }}
        resizeMode={fit}
        style={{ width: '100%', height: '100%' }}
        accessible
        accessibilityIgnoresInvertColors
        accessibilityRole="image"
        accessibilityLabel={label}
        onError={() => {
          setFailed(true);
          onMissing?.();
        }}
      />
    </View>
  );
}

import { Image } from 'react-native';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { supabase } from './supabase';

export type StorageImageAsset = {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
  size?: number | null;
};

export const marketplaceImageTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const maxMarketplaceImageBytes = 20 * 1024 * 1024;

export function validateMarketplaceImage(
  asset: StorageImageAsset,
  maxBytes = maxMarketplaceImageBytes,
): string | null {
  if (
    !marketplaceImageTypes.includes(asset.mimeType as (typeof marketplaceImageTypes)[number]) ||
    (asset.size !== undefined && asset.size !== null && asset.size > maxBytes)
  ) {
    return 'Choose a JPEG, PNG, or WebP image smaller than 20 MB.';
  }
  return null;
}

function responseErrorMessage(responseText: string, status: number): string {
  try {
    const body: unknown = JSON.parse(responseText);
    if (typeof body === 'object' && body !== null) {
      const errorBody = body as { message?: unknown; error?: unknown };
      if (typeof errorBody.message === 'string') return errorBody.message;
      if (typeof errorBody.error === 'string') return errorBody.error;
    }
  } catch {
    // Use the HTTP status when the storage response is not JSON.
  }
  return `Image upload failed (HTTP ${status}).`;
}

export async function uploadImageWithProgress(
  bucket: string,
  path: string,
  asset: StorageImageAsset,
  onProgress: (progress: number) => void,
  maxBytes = maxMarketplaceImageBytes,
): Promise<string> {
  const validationError = validateMarketplaceImage(asset, maxBytes);
  if (validationError) throw new Error(validationError);

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !publishableKey) {
    throw new Error('Supabase image upload configuration is missing.');
  }

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.access_token) throw new Error('Sign in before uploading an image.');

  const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    Image.getSize(
      asset.uri,
      (width, height) => resolve({ width, height }),
      () => reject(new Error('The selected image dimensions could not be read.')),
    );
  });
  const longestSide = Math.max(dimensions.width, dimensions.height);
  const resize =
    longestSide > 1920
      ? [
          {
            resize: dimensions.width >= dimensions.height ? { width: 1920 } : { height: 1920 },
          },
        ]
      : [];
  const format =
    asset.mimeType === 'image/png'
      ? SaveFormat.PNG
      : asset.mimeType === 'image/webp'
        ? SaveFormat.WEBP
        : SaveFormat.JPEG;
  const optimized = await manipulateAsync(asset.uri, resize, {
    compress: 0.82,
    format,
  });
  const optimizedMimeType =
    format === SaveFormat.PNG
      ? 'image/png'
      : format === SaveFormat.WEBP
        ? 'image/webp'
        : 'image/jpeg';
  const fileResponse = await fetch(optimized.uri);
  if (!fileResponse.ok) throw new Error('The selected image could not be read.');
  const file = await fileResponse.blob();
  if (!file.size || file.size > maxBytes) {
    throw new Error(`Choose an image smaller than ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  }

  const encodedPath = path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  if (path.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error('The image storage path is invalid.');
  }

  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(
      'POST',
      `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`,
    );
    request.setRequestHeader('apikey', publishableKey);
    request.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
    request.setRequestHeader('Content-Type', optimizedMimeType);
    request.setRequestHeader('x-upsert', 'false');
    request.timeout = 120_000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(responseErrorMessage(request.responseText, request.status)));
      }
    };
    request.onerror = () => reject(new Error('The image upload could not reach Supabase.'));
    request.ontimeout = () => reject(new Error('The image upload timed out.'));
    request.onabort = () => reject(new Error('The image upload was cancelled.'));
    request.send(file);
  });
  return optimizedMimeType;
}

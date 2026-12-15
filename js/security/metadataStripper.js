function isMobileOrSmallCanvasDevice() {
  const ua = (navigator.userAgent || '').toLowerCase();
  return /android|iphone|ipad|ipod|mobile/i.test(ua);
}

async function detectImageMimeByHeader(file) {
  try {
    const headerBuf = await file.slice(0, 12).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    if (bytes.length < 4) return null;

    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
    // WEBP: "RIFF" .... "WEBP"
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveTargetImageMime(file) {
  if (!file) return null;
  const type = (file.type || '').toLowerCase();

  // PDF, ZIP, metin vb. görsel dışı dosyaları asla işleme alma
  if (type && !type.startsWith('image/')) {
    return null;
  }

  // SVG aktif betik içerebileceği için raster EXIF temizleyicisinden dışlanır
  if (type === 'image/svg+xml') {
    return null;
  }

  // GIF, AVIF vb. diğer görsel biçimlerini bozmamak için doğrudan geçir
  if (type && type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') {
    return null;
  }

  const headerMime = await detectImageMimeByHeader(file);
  return headerMime;
}

/**
 * Yalnızca gerçek JPEG/PNG/WEBP görselleri arka planda görünmez bir <canvas>
 * üzerine çizip yeniden Blob olarak dışa aktararak GPS konumu, cihaz modeli,
 * yazılım ve tarih gibi tüm EXIF/XMP/IPTC meta verilerini temizler.
 * PDF, ZIP ve diğer görsel dışı dosyalara kesinlikle dokunmaz.
 * @param {File} file
 * @returns {Promise<{ file: File, stripped: boolean, originalSize: number, cleanedSize: number }>}
 */
export async function stripImageMetadata(file) {
  const targetMime = await resolveTargetImageMime(file);
  if (!targetMime) {
    return {
      file,
      stripped: false,
      originalSize: file.size,
      cleanedSize: file.size,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  let imageRef = null;

  try {
    const img = await new Promise((resolve, reject) => {
      const imageEl = new Image();
      imageRef = imageEl;
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(new Error('Görsel EXIF temizleme için okunamadı.'));
      imageEl.src = objectUrl;
    });

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Görsel boyutları geçersiz.');
    }

    // Mobil ve tarayıcı canvas bellek sınırlarını aşmamak için aşırı yüksek çözünürlüğü ölçekle
    const maxPixels = isMobileOrSmallCanvasDevice() ? 16000000 : 64000000;
    const maxEdge = isMobileOrSmallCanvasDevice() ? 4096 : 12000;
    let width = naturalWidth;
    let height = naturalHeight;

    if (width > maxEdge || height > maxEdge || width * height > maxPixels) {
      const edgeScale = Math.min(maxEdge / width, maxEdge / height);
      const areaScale = Math.sqrt(maxPixels / (width * height));
      const scale = Math.min(1, edgeScale, areaScale);
      width = Math.max(1, Math.floor(width * scale));
      height = Math.max(1, Math.floor(height * scale));
    }

    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D bağlamı oluşturulamadı.');
    }

    ctx.drawImage(img, 0, 0, width, height);

    const quality = targetMime === 'image/png' ? undefined : 0.92;
    const cleanBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob && blob.size > 0) {
            resolve(blob);
          } else {
            reject(new Error('Temizlenmiş görsel Blob olarak dışa aktarılamadı.'));
          }
        },
        targetMime,
        quality
      );
    });

    const cleanedFile = new File([cleanBlob], file.name, {
      type: targetMime,
      lastModified: 0,
    });

    ctx.clearRect(0, 0, width, height);

    return {
      file: cleanedFile,
      stripped: true,
      originalSize: file.size,
      cleanedSize: cleanedFile.size,
    };
  } finally {
    if (imageRef) {
      imageRef.onload = null;
      imageRef.onerror = null;
      imageRef.src = '';
    }
    URL.revokeObjectURL(objectUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

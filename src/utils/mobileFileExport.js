// Standard Browser PDF & QR Image Download Helper
// Uses jsPDF doc.save() and standard browser file download links cleanly.

export async function exportJsPdfDocument(doc, filename) {
  doc.save(filename);
  return { filename, mode: 'web' };
}

export async function downloadQrImage(imageUrl, filename = 'AquaBest_Payment_QR.png') {
  if (!imageUrl) throw new Error('No QR image available to download.');
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');

  let href = imageUrl;
  let revoke = false;
  if (!String(imageUrl).startsWith('data:')) {
    try {
      const res = await fetch(imageUrl);
      const blob = await res.blob();
      href = URL.createObjectURL(blob);
      revoke = true;
    } catch {
      href = imageUrl;
    }
  }
  const link = document.createElement('a');
  link.href = href;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (revoke) setTimeout(() => URL.revokeObjectURL(href), 2000);
  return { filename: safeName, mode: 'web' };
}

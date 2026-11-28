export function downloadMinutes(text: string, extension: 'txt' | 'md') {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'meeting-minutes.' + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

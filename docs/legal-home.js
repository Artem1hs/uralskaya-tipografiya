'use strict';

if (location.protocol === 'file:') {
  for (const link of document.querySelectorAll('a[href="/"]')) {
    link.href = '../index.html';
  }
}

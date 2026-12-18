'use strict';
const release = require('./electron-builder.release.cjs');
// This selects a Windows certificate. The private key remains on its token.
const thumbprint = (process.env.MOSS_SIGN_THUMBPRINT || '').replace(/\s/g, '').toUpperCase();
if (!/^[A-F0-9]{40}$/.test(thumbprint)) throw Error('Set MOSS_SIGN_THUMBPRINT to a Windows code signing certificate thumbprint');
module.exports = {
  ...release,
  forceCodeSigning: true,
  win: {
    ...release.win,
    signtoolOptions: {
      certificateSha1: thumbprint,
      signingHashAlgorithms: ['sha256'],
      rfc3161TimeStampServer: 'http://timestamp.digicert.com',
    },
  },
};

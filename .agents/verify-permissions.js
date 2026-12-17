#!/usr/bin/env node

/**
 * Script de vérification manuelle des permissions IA
 * Ce script vérifie que les changements sont visibles dans l'interface
 */

const http = require('http');
const url = require('url');

function checkEndpoint(path) {
  return new Promise((resolve, reject) => {
    const urlObj = new url.URL(path, 'http://localhost:6144');
    const options = {
      hostname: 'localhost',
      port: 6144,
      path: urlObj.pathname,
      method: 'GET',
      timeout: 5000
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          hasPermissionModal: data.includes('permission-modal'),
          hasStatusOption: data.includes('permission-status-option'),
          hasTableWrapper: data.includes('permissions-table-wrapper'),
          htmlLength: data.length
        });
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });

    req.end();
  });
}

async function main() {
  console.log('🔍 Vérification de l\'interface des Permissions IA...\n');

  try {
    const result = await checkEndpoint('/');
    
    console.log('✓ Serveur réactif (HTTP', result.status + ')');
    console.log('✓ Taille du HTML:', result.htmlLength, 'bytes');
    console.log('✓ Classes CSS trouvées:');
    console.log('  - permission-modal:', result.hasPermissionModal ? '✓' : '✗');
    console.log('  - permission-status-option:', result.hasStatusOption ? '✓' : '✗');
    console.log('  - permissions-table-wrapper:', result.hasTableWrapper ? '✓' : '✗');
    
    if (result.hasPermissionModal && result.hasStatusOption && result.hasTableWrapper) {
      console.log('\n✓ Interface complète détectée!');
      console.log('\nAccédez à http://localhost:6144/ et allez à "IA Permissions" pour tester interactivement.');
    } else {
      console.log('\n⚠ Certains éléments sont manquants.');
    }
  } catch (err) {
    console.error('✗ Erreur:', err.message);
    process.exit(1);
  }
}

main();

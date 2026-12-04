/* Acesso por aparelho.
 *
 * O dados.json publicado é cifrado com uma chave de dados (AES-256-GCM) que muda a cada publicação.
 * Essa chave é entregue de duas formas:
 *   - a cada APARELHO autorizado: embrulhada para a chave pública dele (ECDH P-256 + HKDF + AES-GCM).
 *     A chave privada do aparelho nasce e fica no próprio navegador (IndexedDB), não exportável.
 *   - ao ADMINISTRADOR: embrulhada com uma chave derivada da senha dele (PBKDF2-SHA256, 600.000 voltas).
 * Nenhuma senha dos vendedores existe. Remover um aparelho = publicar sem a fatia dele.
 */
(function (root) {
  'use strict';

  var ITERACOES = 600000;
  var te = new TextEncoder();
  var td = new TextDecoder();
  var INFO = te.encode('nordi-estoque-aparelho-v3');

  function sub() { return root.crypto.subtle; }

  function suportado() {
    return !!(root.crypto && root.crypto.subtle && root.crypto.getRandomValues);
  }
  function armazenamentoOk() {
    return !!root.indexedDB;
  }

  /* ---------- base64 ---------- */
  function paraB64(buf) {
    var bytes = new Uint8Array(buf);
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function deB64(str) {
    var s = atob(str);
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function paraB64u(buf) { return paraB64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function deB64u(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return deB64(s);
  }
  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  }
  function concat() {
    var n = 0, i;
    for (i = 0; i < arguments.length; i++) n += arguments[i].length;
    var out = new Uint8Array(n), p = 0;
    for (i = 0; i < arguments.length; i++) { out.set(arguments[i], p); p += arguments[i].length; }
    return out;
  }
  function limpaSenha(s) { return String(s == null ? '' : s).trim().normalize('NFC'); }
  function novoSalt() { return root.crypto.getRandomValues(new Uint8Array(16)); }

  function ehProtegido(d) {
    return !!(d && d.cifrado === true && d.versao === 3 && d.iv && d.dados && d.admin && Array.isArray(d.aparelhos));
  }

  /* ---------- chave de dados ---------- */
  function novaChaveDados() {
    return sub().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }
  function cifrarDados(obj, chave) {
    var iv = root.crypto.getRandomValues(new Uint8Array(12));
    return sub().encrypt({ name: 'AES-GCM', iv: iv }, chave, te.encode(JSON.stringify(obj))).then(function (ct) {
      return { iv: paraB64(iv), dados: paraB64(ct) };
    });
  }
  function decifrarDados(env, chave) {
    return sub().decrypt({ name: 'AES-GCM', iv: deB64(env.iv) }, chave, deB64(env.dados)).then(function (pt) {
      return JSON.parse(td.decode(pt));
    });
  }
  function importarChaveDados(raw) {
    return sub().importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  }

  /* ---------- administrador (senha) ---------- */
  function derivarSenha(senha, salt, iteracoes) {
    return sub().importKey('raw', te.encode(limpaSenha(senha)), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return sub().deriveKey(
        { name: 'PBKDF2', salt: salt, iterations: iteracoes || ITERACOES, hash: 'SHA-256' },
        base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    });
  }
  function embrulharAdmin(chaveDados, kek) {
    return sub().exportKey('raw', chaveDados).then(function (raw) {
      var iv = root.crypto.getRandomValues(new Uint8Array(12));
      return sub().encrypt({ name: 'AES-GCM', iv: iv }, kek, raw).then(function (ct) {
        return { iv: paraB64(iv), ct: paraB64(ct) };
      });
    });
  }
  function abrirAdminComChave(env, kek) {
    return sub().decrypt({ name: 'AES-GCM', iv: deB64(env.admin.iv) }, kek, deB64(env.admin.ct)).then(function (raw) {
      return importarChaveDados(raw);
    }).then(function (dk) {
      return decifrarDados(env, dk).then(function (obj) { return { obj: obj, kek: kek }; });
    });
  }
  function abrirAdmin(env, senha) {
    return derivarSenha(senha, deB64(env.admin.salt), env.admin.iter).then(function (kek) { return abrirAdminComChave(env, kek); });
  }

  var LS_ADMIN = 'nordi_admin_v3';
  function lembrarAdmin(kek, saltB64) {
    return sub().exportKey('raw', kek).then(function (raw) {
      try { localStorage.setItem(LS_ADMIN, JSON.stringify({ k: paraB64(raw), s: saltB64 })); } catch (e) {}
    });
  }
  function adminLembrada(env) {
    var r = null;
    try { r = JSON.parse(localStorage.getItem(LS_ADMIN) || 'null'); } catch (e) { r = null; }
    if (!r || !r.k || r.s !== env.admin.salt) return Promise.resolve(null);
    return sub().importKey('raw', deB64(r.k), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']).catch(function () { return null; });
  }
  function adminGuardada() {
    try { return localStorage.getItem(LS_ADMIN) !== null; } catch (e) { return false; }
  }
  function esquecerAdmin() {
    try { localStorage.removeItem(LS_ADMIN); } catch (e) {}
  }

  /* ---------- aparelhos ---------- */
  function pubBytes(pubB64u) {
    var b;
    try { b = deB64u(pubB64u); } catch (e) { return null; }
    return (b.length === 65 && b[0] === 4) ? b : null;
  }
  function importarPub(pubB64u) {
    var b = pubBytes(pubB64u);
    if (!b) return Promise.reject(new Error('codigo'));
    return sub().importKey('raw', b, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  }
  function validarPub(pubB64u) {
    return importarPub(pubB64u).then(function () { return true; }, function () { return false; });
  }
  /* id curto e público de um aparelho + confirmação para conferir por WhatsApp */
  function identidade(pubB64u) {
    var b = pubBytes(pubB64u);
    if (!b) return Promise.reject(new Error('codigo'));
    return sub().digest('SHA-256', b).then(function (h) {
      var x = hex(h);
      return { id: x.slice(0, 12), curto: (x.slice(0, 4) + '-' + x.slice(4, 8)).toUpperCase() };
    });
  }
  /* procura, no texto colado, um código de aparelho (87 letras/números/-/_) */
  function extrairCodigo(texto) {
    var partes = String(texto || '').split(/[^A-Za-z0-9_-]+/);
    for (var i = 0; i < partes.length; i++) if (partes[i].length === 87 && pubBytes(partes[i])) return partes[i];
    return null;
  }

  function chaveDoEnvelope(privada, publica, epkRaw, devPubRaw) {
    return sub().deriveBits({ name: 'ECDH', public: publica }, privada, 256).then(function (bits) {
      return sub().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    }).then(function (hk) {
      return sub().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: concat(INFO, epkRaw, devPubRaw) },
        hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function embrulharParaAparelho(chaveDados, pubB64u) {
    var devRaw = pubBytes(pubB64u), devPub, eph, epkRaw;
    return importarPub(pubB64u).then(function (p) {
      devPub = p;
      return sub().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    }).then(function (par) {
      eph = par;
      return sub().exportKey('raw', eph.publicKey);
    }).then(function (raw) {
      epkRaw = new Uint8Array(raw);
      return chaveDoEnvelope(eph.privateKey, devPub, epkRaw, devRaw);
    }).then(function (k) {
      return sub().exportKey('raw', chaveDados).then(function (dk) {
        var iv = root.crypto.getRandomValues(new Uint8Array(12));
        return sub().encrypt({ name: 'AES-GCM', iv: iv }, k, dk).then(function (ct) {
          return { epk: paraB64u(epkRaw), iv: paraB64(iv), ct: paraB64(ct) };
        });
      });
    });
  }
  function abrirComoAparelho(slot, aparelho) {
    var epkRaw = deB64u(slot.epk), devRaw = pubBytes(aparelho.pub);
    return sub().importKey('raw', epkRaw, { name: 'ECDH', namedCurve: 'P-256' }, true, []).then(function (epk) {
      return chaveDoEnvelope(aparelho.priv, epk, epkRaw, devRaw);
    }).then(function (k) {
      return sub().decrypt({ name: 'AES-GCM', iv: deB64(slot.iv) }, k, deB64(slot.ct));
    }).then(importarChaveDados);
  }

  /* chave do próprio aparelho, guardada no IndexedDB (a privada não é exportável) */
  function abrirDB() {
    return new Promise(function (ok, erro) {
      var r;
      try { r = root.indexedDB.open('nordi-estoque', 1); } catch (e) { erro(e); return; }
      r.onupgradeneeded = function () { r.result.createObjectStore('chaves'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { erro(r.error || new Error('idb')); };
      r.onblocked = function () { erro(new Error('idb')); };
    });
  }
  function lerAparelho(db) {
    return new Promise(function (ok, erro) {
      var q = db.transaction('chaves', 'readonly').objectStore('chaves').get('aparelho');
      q.onsuccess = function () { ok(q.result || null); };
      q.onerror = function () { erro(q.error); };
    });
  }
  function gravarAparelho(db, obj) {
    return new Promise(function (ok) {
      var q = db.transaction('chaves', 'readwrite').objectStore('chaves').add(obj, 'aparelho');
      q.onsuccess = function () { ok(true); };
      q.onerror = function (e) { e.preventDefault(); ok(false); }; /* outra aba já criou */
    });
  }
  function meuAparelho() {
    return abrirDB().then(function (db) {
      return lerAparelho(db).then(function (a) {
        if (a && a.priv && a.pub) return a;
        return sub().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']).then(function (par) {
          return sub().exportKey('raw', par.publicKey).then(function (raw) {
            var novo = { priv: par.privateKey, pub: paraB64u(raw), criado: new Date().toISOString() };
            return gravarAparelho(db, novo).then(function (criou) { return criou ? novo : lerAparelho(db); });
          });
        });
      });
    });
  }
  /* tenta abrir o dados.json com a chave deste aparelho */
  function abrirComoDispositivo(env, aparelho) {
    return identidade(aparelho.pub).then(function (id) {
      var slot = null;
      env.aparelhos.forEach(function (a) { if (a.id === id.id) slot = a; });
      if (!slot) return { autorizado: false, id: id };
      return abrirComoAparelho(slot, aparelho).then(function (dk) { return decifrarDados(env, dk); }).then(
        function (obj) { return { autorizado: true, obj: obj, id: id }; },
        function () { return { autorizado: false, id: id, erro: true }; });
    });
  }

  /* ---------- montar o arquivo ---------- */
  /* opc: { aparelhos:[{nome,pub}], adminKek, adminSalt (b64), adminIter } */
  function montar(obj, opc) {
    return novaChaveDados().then(function (dk) {
      return cifrarDados(obj, dk).then(function (c) {
        return embrulharAdmin(dk, opc.adminKek).then(function (sa) {
          return Promise.all(opc.aparelhos.map(function (a) {
            return Promise.all([identidade(a.pub), embrulharParaAparelho(dk, a.pub)]).then(function (r) {
              return { id: r[0].id, nome: a.nome, pub: a.pub, epk: r[1].epk, iv: r[1].iv, ct: r[1].ct };
            });
          })).then(function (slots) {
            return {
              versao: 3, cifrado: true, iv: c.iv, dados: c.dados,
              admin: { iter: opc.adminIter, salt: opc.adminSalt, iv: sa.iv, ct: sa.ct },
              aparelhos: slots
            };
          });
        });
      });
    });
  }

  root.Cripto = {
    ITERACOES: ITERACOES, suportado: suportado, armazenamentoOk: armazenamentoOk, ehProtegido: ehProtegido,
    novoSalt: novoSalt, limpaSenha: limpaSenha, deB64: deB64, paraB64: paraB64, deB64u: deB64u, paraB64u: paraB64u,
    derivarSenha: derivarSenha, abrirAdmin: abrirAdmin, abrirAdminComChave: abrirAdminComChave,
    lembrarAdmin: lembrarAdmin, adminLembrada: adminLembrada, adminGuardada: adminGuardada, esquecerAdmin: esquecerAdmin,
    validarPub: validarPub, identidade: identidade, extrairCodigo: extrairCodigo,
    meuAparelho: meuAparelho, abrirComoDispositivo: abrirComoDispositivo, montar: montar
  };
})(window);

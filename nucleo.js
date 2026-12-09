/* Regras da consulta de calçados (usadas pela tela e pela página de atualização). */
(function (root) {
  'use strict';

  var TAMANHOS = [37, 38, 39, 40, 41, 42, 43, 44];
  var NAO_CALCADO = /^(CALCA|BERMUDA|CAMISA|CAMISETA|CINTO|SHORT)/;

  function norm(s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase().replace(/\s+/g, ' ').trim();
  }

  function texto(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  }

  function numero(v) {
    if (typeof v === 'number') return v;
    var s = String(v == null ? '' : v).trim();
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    var n = Number(s);
    return isNaN(n) ? 0 : n;
  }

  /* linhas: [{produto, qtd}] -> [{n, t:[8 quantidades de 37 a 44], f: pares fora de 37-44}]
     apelidos (opcional): { CHAVE_DO_NOME_NO_ESTOQUE: {de, para} } troca o nome do estoque pelo nome da Lista */
  function agruparEstoque(linhas, apelidos) {
    var mapa = new Map();
    linhas.forEach(function (r) {
      var nome = texto(r.produto);
      var m = nome.match(/^(.*?)\s*([0-9]+)$/);
      if (!m || !m[1]) return;
      var tam = Number(m[2]);
      if (tam < 33 || tam > 48 || NAO_CALCADO.test(norm(nome))) return;
      var q = numero(r.qtd);
      if (!(q > 0)) q = 0;
      var base = m[1].trim();
      var key = norm(base);
      var ap = apelidos && apelidos[key];
      if (ap && ap.para) { base = ap.para; key = norm(base); }
      var o = mapa.get(key);
      if (!o) {
        o = { n: base, t: [0, 0, 0, 0, 0, 0, 0, 0], f: 0 };
        mapa.set(key, o);
      }
      var i = TAMANHOS.indexOf(tam);
      if (i >= 0) o.t[i] += q; else o.f += q;
    });
    return Array.from(mapa.values()).sort(function (a, b) {
      return a.n.localeCompare(b.n, 'pt');
    });
  }

  /* linhas: [{modelo, cor, tamanhos, local}] -> [[modelo, cor, tamanhos, local]] */
  function lerLista(linhas) {
    var out = [];
    linhas.forEach(function (r) {
      var modelo = texto(r.modelo);
      var local = texto(r.local);
      if (!modelo || !local || modelo.charAt(0) === '(') return;
      out.push([modelo, texto(r.cor), texto(r.tamanhos).replace(/^'/, ''), local]);
    });
    return out;
  }

  function tamanhoValido(n) { return n >= 33 && n <= 48; }

  /* "40, 42x2, 2x43" -> [{tam:40,q:1},{tam:42,q:2},{tam:43,q:2}]
     Sem "x", vale 1 par. Número que não parece tamanho de calçado (33 a 48) é ignorado. */
  function lerTamanhos(txt) {
    var s = String(txt == null ? '' : txt).toLowerCase()
      .replace(/[×*]/g, 'x').replace(/\s*x\s*/g, 'x');
    var out = [];
    s.split(/[^0-9x]+/).forEach(function (tk) {
      if (!tk) return;
      var tam, q, m = /^(\d{1,3})$/.exec(tk);
      if (m) { tam = Number(m[1]); q = 1; }
      else {
        m = /^(\d{1,3})x(\d{1,3})$/.exec(tk);
        if (!m) return;
        var a = Number(m[1]), b = Number(m[2]);
        if (tamanhoValido(a) && !tamanhoValido(b)) { tam = a; q = b; }
        else if (tamanhoValido(b) && !tamanhoValido(a)) { tam = b; q = a; }
        else return;
      }
      if (tamanhoValido(tam) && q > 0) out.push({ tam: tam, q: q });
    });
    return out;
  }

  /* Tipo do local, pelo nome: 'dep' = depósito (fora da loja, entrega no dia seguinte),
     'dev' = separado para devolver (não conta como disponível), 'loja' = qualquer outro. */
  var DEPOSITOS = ['PAIVA', 'APTO', 'DEPOSITO'];
  function tipoLocal(local) {
    var n = norm(local);
    if (/^DEVOL/.test(n)) return 'dev';
    for (var i = 0; i < DEPOSITOS.length; i++) {
      if (n === DEPOSITOS[i] || n.indexOf(DEPOSITOS[i] + ' ') === 0) return 'dep';
    }
    return 'loja';
  }

  /* um chip por local, na ordem em que aparecem na Lista: [{local, tams, qs, txt}] */
  function montarChips(entradas, porTam) {
    var chips = [], idx = {};
    entradas.forEach(function (c) {
      if (idx[c.ln] === undefined) { idx[c.ln] = chips.length; chips.push({ local: c.local, tams: [], qs: [] }); }
    });
    TAMANHOS.forEach(function (tam, i) {
      porTam[i].forEach(function (x) {
        var l = chips[idx[norm(x.local)]];
        l.tams.push(tam); l.qs.push(x.q);
      });
    });
    chips = chips.filter(function (l) { return l.tams.length; });
    chips.forEach(function (l) {
      l.txt = l.tams.map(function (t, j) { return l.qs[j] > 1 ? t + '×' + l.qs[j] : String(t); }).join(', ');
    });
    return chips;
  }

  /* estoque (de agruparEstoque) + lista (de lerLista) -> modelos.
     A Lista é o mapa de onde estão os pares (padrão: 1 par por tamanho listado; "40x2" = 2 pares).
     O mapa vale mais que o sistema. Por tamanho:
       na loja   = o que a Lista põe em locais da loja;
       depósito  = o maior entre o que a Lista põe em PAIVA/APTO e o que o sistema tem a mais
                   (sistema - loja - devolver), nunca negativo;
       devolver  = pares em DEVOLVER/DEVOLUÇÃO: ficam fora da conta (ainda estão no sistema, mas não se vendem);
       total mostrado = loja + depósito.
     Se a Lista tem mais pares que o sistema, isso só vira aviso. */
  function juntar(estoque, lista) {
    var pedidos = new Map();
    lista.forEach(function (r) {
      var k = norm(r[0] + ' ' + r[1]);
      var arr = pedidos.get(k);
      if (!arr) { arr = []; pedidos.set(k, arr); }
      var tipo = tipoLocal(r[3]);
      lerTamanhos(r[2]).forEach(function (x) {
        var ln = norm(r[3]);
        var igual = arr.filter(function (y) { return y.tam === x.tam && y.ln === ln; })[0];
        if (igual) igual.q = Math.max(igual.q, x.q);   /* linha repetida não soma */
        else arr.push({ local: r[3], ln: ln, tipo: tipo, tam: x.tam, q: x.q });
      });
    });
    var chaves = new Set();
    var modelos = estoque.map(function (e) {
      var key = norm(e.n);
      chaves.add(key);
      var partes = e.n.split(' ');
      var pe = pedidos.get(key) || [];
      var loja = [], dep = [], dev = [], depMapa = [], tef = [], sis = [];
      var porTam = [], porTamDep = [], porTamDev = [], excesso = [];
      var lojaTotal = 0, depTotal = 0, devTotal = 0, totalSis = 0;
      TAMANHOS.forEach(function (tam, i) {
        var L = 0, D = 0, R = 0, lst = [], lstDep = [], lstDev = [], nomes = [];
        pe.forEach(function (c) {
          if (c.tam !== tam) return;
          nomes.push(c.local);
          if (c.tipo === 'dev') { R += c.q; lstDev.push({ local: c.local, q: c.q }); }
          else if (c.tipo === 'dep') { D += c.q; lstDep.push({ local: c.local, q: c.q }); }
          else { L += c.q; lst.push({ local: c.local, q: c.q }); }
        });
        var sistema = e.t[i];
        var d = Math.max(D, sistema - L - R, 0);
        loja.push(L); dep.push(d); dev.push(R); depMapa.push(D);
        sis.push(sistema);
        tef.push(L + d);
        porTam.push(lst); porTamDep.push(lstDep); porTamDev.push(lstDev);
        lojaTotal += L; depTotal += d; devTotal += R; totalSis += sistema;
        if (L + D + R > sistema) excesso.push({ tam: tam, pedido: L + D + R, estoque: sistema, locais: nomes });
      });
      var total = lojaTotal + depTotal;
      var lojaEnt = pe.filter(function (c) { return c.tipo === 'loja'; });
      var depEnt = pe.filter(function (c) { return c.tipo === 'dep'; });
      var devEnt = pe.filter(function (c) { return c.tipo === 'dev'; });
      return {
        key: key,
        nome: e.n,
        modelo: partes[0],
        cor: partes.slice(1).join(' '),
        t: tef,
        sis: sis,
        total: total,
        totalSis: totalSis,
        fora: e.f || 0,
        naLista: pe.length > 0,
        loja: loja,
        dep: dep,
        dev: dev,
        depMapa: depMapa,
        porTam: porTam,
        porTamDep: porTamDep,
        porTamDev: porTamDev,
        lojaTotal: lojaTotal,
        depTotal: depTotal,
        devTotal: devTotal,
        excesso: excesso,
        locais: montarChips(lojaEnt, porTam),
        locaisDep: montarChips(depEnt, porTamDep),
        locaisDev: montarChips(devEnt, porTamDev)
      };
    });
    var semEstoque = [];
    lista.forEach(function (r) {
      var k = norm(r[0] + ' ' + r[1]);
      var nome = (r[0] + ' ' + r[1]).trim();
      if (!chaves.has(k) && semEstoque.indexOf(nome) < 0) semEstoque.push(nome);
    });
    return { modelos: modelos, listaSemEstoque: semEstoque };
  }

  /* situação de um tamanho: {total, sis, dif, loja, dep, devolver, depMapa, locais, locaisDep, locaisDev} */
  function situacao(m, tam) {
    var i = TAMANHOS.indexOf(tam);
    if (i < 0) return { total: 0, sis: 0, dif: 0, loja: 0, dep: 0, devolver: 0, depMapa: 0, locais: [], locaisDep: [], locaisDev: [] };
    return {
      total: m.t[i], sis: m.sis[i],
      dif: Math.max(0, m.loja[i] + m.depMapa[i] + m.dev[i] - m.sis[i]),
      loja: m.loja[i], dep: m.dep[i], devolver: m.dev[i], depMapa: m.depMapa[i],
      locais: m.porTam[i], locaisDep: m.porTamDep[i], locaisDev: m.porTamDev[i]
    };
  }

  /* locais onde está o tamanho pedido (texto) */
  function localDoTamanho(m, tam) {
    return situacao(m, tam).locais.map(function (l) { return l.local; }).join(' · ');
  }

  function totais(modelos) {
    var pares = 0, loja = 0, dep = 0, dev = 0, sistema = 0;
    modelos.forEach(function (m) { pares += m.total; loja += m.lojaTotal; dep += m.depTotal; dev += m.devTotal; sistema += m.totalSis; });
    return { pares: pares, sistema: sistema, loja: loja, dep: dep, dev: dev, modelos: modelos.length };
  }

  /* iso 'AAAA-MM-DD'; hoje: Date. Devolve {nivel:'ok'|'bad'|'warn', texto} */
  function statusData(iso, hoje) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return { nivel: 'warn', texto: 'Sem data do estoque' };
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    var dias = Math.round((h - d) / 86400000);
    var dm = m[3] + '/' + m[2];
    if (dias < 0) return { nivel: 'warn', texto: 'Data do estoque no futuro · ' + dm };
    if (dias === 0) return { nivel: 'ok', texto: 'Estoque de hoje · ' + dm };
    if (dias === 1) return { nivel: 'ok', texto: 'Estoque de ontem · ' + dm };
    return { nivel: 'bad', texto: 'Estoque de ' + dm + ' · há ' + dias + ' dias. Atualize' };
  }

  var api = {
    TAMANHOS: TAMANHOS, norm: norm, texto: texto, numero: numero,
    agruparEstoque: agruparEstoque, lerLista: lerLista, juntar: juntar,
    lerTamanhos: lerTamanhos, situacao: situacao, tipoLocal: tipoLocal,
    localDoTamanho: localDoTamanho, totais: totais, statusData: statusData
  };
  root.Nucleo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

import type { Investment } from '@/hooks/useInvestments';

export type SyncAction = 'new' | 'aporte' | 'resgate' | 'ajuste' | 'unchanged';

export interface ParsedImportAsset {
  tempId: string;
  ticker: string;
  name: string;
  type: string;
  quantity: number;
  averagePrice: number;
  totalInvested: number;
  currentPrice?: number;
  currentBalance?: number;
  institution?: string;
  currency: 'BRL' | 'USD';
}

export interface SyncDiffItem extends ParsedImportAsset {
  action: SyncAction;
  existingId?: string;
  existingName?: string;
  existingQuantity?: number;
  existingAveragePrice?: number;
  existingTotalInvested?: number;
  deltaQuantity: number;
  deltaTotalInvested: number;
  impliedUnitPrice?: number;
  reason: string;
  selected: boolean;
}

export interface MissingPortfolioAsset {
  investmentId: string;
  ticker?: string | null;
  name: string;
  typeName?: string;
  quantity: number;
  averagePrice: number;
  totalInvested: number;
  currentBalance: number;
  currency: 'BRL' | 'USD';
  removeSelected: boolean;
}

export interface SyncPlan {
  items: SyncDiffItem[];
  missing: MissingPortfolioAsset[];
  summary: {
    newCount: number;
    aporteCount: number;
    resgateCount: number;
    ajusteCount: number;
    unchangedCount: number;
    missingCount: number;
  };
}

export interface SyncExecutionPayload {
  items: SyncDiffItem[];
  unchangedQuotes: SyncDiffItem[];
  removeIds: string[];
  mode: 'sync' | 'append';
  syncDate: string;
}

export interface SyncExecutionResult {
  success: boolean;
  created: number;
  updated: number;
  removed: number;
  quotesRefreshed: number;
  skipped: number;
  error?: string;
}

const USD_ETFS = ['VXUS', 'IVV', 'TFLO', 'VOO', 'QQQ', 'VTI', 'VT', 'SCHD', 'SPY', 'BND'];

export function normalizeCsvHeader(header: string): string {
  return String(header || '').replace(/^\uFEFF/, '').trim();
}

export function parseNumberInput(val: string | number | null | undefined): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (val === null || val === undefined) return 0;
  let str = String(val).replace(/[^0-9,.-]/g, '').trim();
  if (!str) return 0;
  if (str.includes('.') && str.includes(',')) {
    str = str.replace(/\./g, '').replace(',', '.');
  } else if (str.includes(',')) {
    str = str.replace(',', '.');
  }
  const parsed = parseFloat(str);
  return isNaN(parsed) ? 0 : parsed;
}

export function isUsdCurrency(val: string | number | null | undefined): boolean {
  if (!val) return false;
  const str = String(val).toUpperCase();
  return str.includes('US$') || str.includes('USD') || str.includes('U$') || (str.includes('$') && !str.includes('R$'));
}

export function normalizeMatchKey(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\.\.\.|…)+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function getRowField(row: Record<string, any>, keys: string[]): any {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  // Fallback in case headers still carry BOM or casing differences
  const rowKeys = Object.keys(row);
  for (const key of keys) {
    const normalizedTarget = normalizeCsvHeader(key).toLowerCase();
    const matchedKey = rowKeys.find(rk => normalizeCsvHeader(rk).toLowerCase() === normalizedTarget);
    if (matchedKey && row[matchedKey] !== undefined && row[matchedKey] !== null && String(row[matchedKey]).trim() !== '') {
      return row[matchedKey];
    }
  }
  return undefined;
}

export function processInvestidor10Rows(rows: Record<string, any>[]): ParsedImportAsset[] {
  if (!rows || rows.length === 0) return [];

  const parsed: ParsedImportAsset[] = [];

  rows.forEach((row, idx) => {
    const rawTicker = getRowField(row, [
      'Ticker',
      'Código',
      'Codigo',
      'Ativo',
      'Código de Negociação',
      'Papel'
    ]);
    const ticker = String(rawTicker || '').toUpperCase().trim();

    const rawName = getRowField(row, ['Nome', 'Empresa', 'Razão Social', 'Produto']);
    const name = String(rawName || ticker || `Ativo ${idx + 1}`).trim();

    if (!ticker && !rawName) return;
    if (ticker === 'ATIVO' || ticker === 'TICKER' || name === 'Ativo' || name === 'Nome') return;

    const rawQty = getRowField(row, ['Quantidade', 'Qtd', 'Qtd.', 'Quant.', 'Quant']);
    const quantity = parseNumberInput(rawQty) || 1;

    const rawPrice = getRowField(row, [
      'Preço Médio',
      'Preco Medio',
      'Preço',
      'Preco',
      'Preço de Compra',
      'Valor Unitário'
    ]);

    const rawCurPrice = getRowField(row, ['Preço Atual', 'Preco Atual', 'Cotação', 'Cotacao']);
    const rawVariacao = getRowField(row, ['Variação', 'Variacao']);
    const rawTotal = getRowField(row, [
      'Total Investido',
      'Valor Total',
      'Total',
      'Valor da Operação',
      'Custo Total'
    ]);
    const rawSaldo = getRowField(row, ['Saldo', 'Posição', 'Valor Atual']);
    const rawType = getRowField(row, ['Tipo de ativo', 'Tipo', 'Categoria', 'Classe']);
    const typeStr = String(rawType || '').trim();

    const isUsd = (
      isUsdCurrency(rawPrice) ||
      isUsdCurrency(rawCurPrice) ||
      isUsdCurrency(rawTotal) ||
      isUsdCurrency(rawSaldo) ||
      typeStr.toLowerCase().includes('intern') ||
      typeStr.toLowerCase().includes('eua') ||
      typeStr.toLowerCase().includes('exterior') ||
      USD_ETFS.includes(ticker)
    );

    const lowerName = name.toLowerCase();
    let type = typeStr;

    if (!type) {
      if (['BTC', 'ETH', 'SOL', 'USDT'].includes(ticker)) type = 'Criptomoedas';
      else if (ticker.endsWith('11')) type = 'FIIs';
      else if (/^[A-Z]{4}\d[A-Z]?$/.test(ticker)) type = 'Ações';
      else if (isUsd) type = 'ETFs Internacionais';
      else if (lowerName.includes('prev') || lowerName.includes('pgbl') || lowerName.includes('vgbl')) type = 'Previdência Privada';
      else if (lowerName.includes('tesouro')) type = 'Tesouro Direto';
      else type = 'Renda Fixa';
    } else {
      const lowerType = type.toLowerCase();
      if (lowerType.includes('intern') || (isUsd && lowerType.includes('etf'))) {
        type = 'ETFs Internacionais';
      } else if (lowerType.includes('etf')) {
        type = 'ETFs';
      } else if (lowerType.includes('ação') || lowerType.includes('acoes') || lowerType.includes('ações')) {
        type = 'Ações';
      } else if (lowerType.includes('fii')) {
        type = 'FIIs';
      } else if (lowerType.includes('cripto')) {
        type = 'Criptomoedas';
      } else if (lowerType.includes('tesouro')) {
        type = 'Tesouro Direto';
      } else if (lowerType.includes('prev') || lowerType.includes('pgbl') || lowerType.includes('vgbl')) {
        type = 'Previdência Privada';
      } else if (lowerType.includes('fundo') || lowerType.includes('renda fixa')) {
        type = (lowerName.includes('prev') || lowerName.includes('pgbl') || lowerName.includes('vgbl'))
          ? 'Previdência Privada'
          : 'Renda Fixa';
      }
    }

    let averagePrice = parseNumberInput(rawPrice);
    const currentPrice = parseNumberInput(rawCurPrice);
    const currentBalance = parseNumberInput(rawSaldo);
    let totalInvested = parseNumberInput(rawTotal);

    // Reconstruct missing average price (e.g., Tesouro Direto) from Preço Atual and Variação%
    if (averagePrice === 0) {
      const hasRawVariacao = rawVariacao !== undefined && rawVariacao !== null && String(rawVariacao).trim() !== '';
      const variacao = parseNumberInput(rawVariacao);
      if (currentPrice > 0 && hasRawVariacao && (1 + variacao / 100) > 0.01) {
        averagePrice = currentPrice / (1 + variacao / 100);
      } else if (currentPrice > 0) {
        averagePrice = currentPrice;
      } else if (currentBalance > 0 && quantity > 0) {
        averagePrice = currentBalance / quantity;
      }
    }

    if (!totalInvested && quantity > 0 && averagePrice > 0) {
      totalInvested = Number((quantity * averagePrice).toFixed(2));
    }

    const rawInst = getRowField(row, ['Instituição', 'Instituicao', 'Corretora', 'Banco']);
    const institution = String(rawInst || '').trim() || (isUsd ? 'Internacional' : 'Investidor10');

    parsed.push({
      tempId: `asset-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
      ticker,
      name,
      type,
      quantity: Number(quantity.toFixed(8)),
      averagePrice: Number(averagePrice.toFixed(4)),
      totalInvested: Number((totalInvested || quantity * averagePrice).toFixed(2)),
      currentPrice: currentPrice > 0 ? Number(currentPrice.toFixed(4)) : undefined,
      currentBalance: currentBalance > 0 ? Number(currentBalance.toFixed(2)) : undefined,
      institution,
      currency: isUsd ? 'USD' : 'BRL'
    });
  });

  return parsed;
}

export function findMatchingInvestment(
  asset: ParsedImportAsset,
  existingInvestments: Investment[],
  usedIds: Set<string>
): Investment | undefined {
  const incomingTickerKey = normalizeMatchKey(asset.ticker);
  const incomingNameKey = normalizeMatchKey(asset.name);

  // 1. Exact normalized ticker match
  if (incomingTickerKey) {
    const tickerMatch = existingInvestments.find(inv => {
      if (usedIds.has(inv.id)) return false;
      const existingTickerKey = normalizeMatchKey(inv.ticker || '');
      return Boolean(existingTickerKey && existingTickerKey === incomingTickerKey);
    });
    if (tickerMatch) return tickerMatch;
  }

  // 2. Exact normalized name match (including cross-checking inv.name vs asset.ticker and inv.ticker vs asset.name)
  const exactNameMatch = existingInvestments.find(inv => {
    if (usedIds.has(inv.id)) return false;
    const existingNameKey = normalizeMatchKey(inv.name);
    const existingTickerKey = normalizeMatchKey(inv.ticker || '');
    if (incomingNameKey && existingNameKey === incomingNameKey) return true;
    if (incomingTickerKey && existingNameKey === incomingTickerKey) return true;
    if (incomingNameKey && existingTickerKey && existingTickerKey === incomingNameKey) return true;
    return false;
  });
  if (exactNameMatch) return exactNameMatch;

  // 3. Truncated prefix match for Investidor10 names ending in "..."
  const incomingHasEllipsis = /(\.\.\.|…)\s*$/.test(asset.name) || /(\.\.\.|…)\s*$/.test(asset.ticker);
  const candidateIncoming = incomingNameKey || incomingTickerKey;
  if (incomingHasEllipsis && candidateIncoming.length >= 8) {
    const prefixMatch = existingInvestments.find(inv => {
      if (usedIds.has(inv.id)) return false;
      const existingNameKey = normalizeMatchKey(inv.name);
      if (existingNameKey.length < 8) return false;
      return existingNameKey.startsWith(candidateIncoming) || candidateIncoming.startsWith(existingNameKey);
    });
    if (prefixMatch) return prefixMatch;
  }

  return undefined;
}

export function evaluateDiffItem(asset: ParsedImportAsset, existing?: Investment): SyncDiffItem {
  if (!existing) {
    return {
      ...asset,
      action: 'new',
      deltaQuantity: asset.quantity,
      deltaTotalInvested: asset.totalInvested,
      reason: 'Novo ativo na carteira',
      selected: true
    };
  }

  const oldQty = Number(existing.quantity) || 0;
  const oldAvg = Number(existing.average_price) || 0;
  const oldTotal = Number(existing.total_invested) || Number((oldQty * oldAvg).toFixed(2));

  const newQty = asset.quantity;
  const newAvg = asset.averagePrice;
  const newTotal = asset.totalInvested > 0
    ? asset.totalInvested
    : Number((newQty * newAvg).toFixed(2));

  const deltaQuantity = Number((newQty - oldQty).toFixed(8));
  const deltaTotalInvested = Number((newTotal - oldTotal).toFixed(2));

  const qtyTol = Math.max(0.0001, Math.abs(oldQty) * 0.0001);
  const totalTol = asset.currency === 'USD' ? 0.15 : 0.75;
  const avgTol = Math.max(0.02, oldAvg * 0.003);

  const qtyUnchanged = Math.abs(deltaQuantity) <= qtyTol;
  const totalUnchanged = Math.abs(deltaTotalInvested) <= totalTol;
  const avgUnchanged = Math.abs(newAvg - oldAvg) <= avgTol;

  let action: SyncAction;
  let reason: string;
  let impliedUnitPrice: number | undefined;
  let selected = true;

  if (qtyUnchanged && (totalUnchanged || avgUnchanged)) {
    action = 'unchanged';
    reason = 'Posição idêntica à carteira atual';
    selected = false;
  } else if (deltaQuantity > qtyTol && deltaTotalInvested > 0.01) {
    action = 'aporte';
    impliedUnitPrice = Number((deltaTotalInvested / deltaQuantity).toFixed(4));
    reason = 'Novo aporte detectado';
  } else if (qtyUnchanged && deltaTotalInvested > totalTol) {
    action = 'aporte';
    reason = 'Aumento no valor investido';
  } else if (deltaQuantity < -qtyTol) {
    action = 'resgate';
    reason = 'Venda parcial / redução de cotas';
  } else {
    action = 'ajuste';
    reason = 'Ajuste de quantidade ou preço médio';
  }

  return {
    ...asset,
    action,
    existingId: existing.id,
    existingName: existing.name,
    existingQuantity: oldQty,
    existingAveragePrice: oldAvg,
    existingTotalInvested: oldTotal,
    deltaQuantity,
    deltaTotalInvested,
    impliedUnitPrice,
    reason,
    selected
  };
}

const ACTION_PRIORITY: Record<SyncAction, number> = {
  aporte: 0,
  new: 1,
  resgate: 2,
  ajuste: 3,
  unchanged: 4
};

export function computeSyncPlan(
  incoming: ParsedImportAsset[],
  existingInvestments: Investment[]
): SyncPlan {
  const usedIds = new Set<string>();
  const items: SyncDiffItem[] = [];

  for (const asset of incoming) {
    const match = findMatchingInvestment(asset, existingInvestments, usedIds);
    if (match) {
      usedIds.add(match.id);
    }
    items.push(evaluateDiffItem(asset, match));
  }

  items.sort((a, b) => ACTION_PRIORITY[a.action] - ACTION_PRIORITY[b.action]);

  const missing: MissingPortfolioAsset[] = existingInvestments
    .filter(inv => !usedIds.has(inv.id))
    .map(inv => ({
      investmentId: inv.id,
      ticker: inv.ticker,
      name: inv.name,
      typeName: inv.investment_type?.name,
      quantity: Number(inv.quantity) || 0,
      averagePrice: Number(inv.average_price) || 0,
      totalInvested: Number(inv.total_invested) || 0,
      currentBalance: Number(inv.current_balance) || 0,
      currency: inv.currency === 'USD' ? 'USD' : 'BRL',
      removeSelected: false
    }));

  const summary = {
    newCount: items.filter(i => i.action === 'new').length,
    aporteCount: items.filter(i => i.action === 'aporte').length,
    resgateCount: items.filter(i => i.action === 'resgate').length,
    ajusteCount: items.filter(i => i.action === 'ajuste').length,
    unchangedCount: items.filter(i => i.action === 'unchanged').length,
    missingCount: missing.length
  };

  return { items, missing, summary };
}

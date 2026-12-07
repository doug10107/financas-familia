import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import type {
  SyncDiffItem,
  SyncExecutionPayload,
  SyncExecutionResult
} from '@/lib/investments/investidor10Sync';

export type InvestmentType = {
  id: string;
  name: string;
  icon: string;
  color: string;
};

export type Investment = {
  id: string;
  name: string;
  ticker?: string | null;
  institution: string | null;
  current_balance: number;
  total_invested: number;
  total_earnings?: number;
  quantity?: number | null;
  average_price?: number | null;
  current_price?: number | null;
  currency?: 'BRL' | 'USD' | string | null;
  plan_type?: string | null; // e.g. 'PGBL' | 'VGBL'
  tax_regime?: string | null; // e.g. 'Regressivo' | 'Progressivo'
  notes: string | null;
  due_date?: string | null;
  type_id: string | null;
  investment_type?: InvestmentType;
  entries?: InvestmentEntry[];
};

export type InvestmentEntry = {
  id: string;
  investment_id: string;
  type: 'aporte' | 'resgate' | 'rendimento';
  amount: number;
  quantity?: number | null;
  unit_price?: number | null;
  fees?: number | null;
  currency?: 'BRL' | 'USD' | string | null;
  date: string;
  notes: string | null;
};

export function useInvestments() {
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [types, setTypes] = useState<InvestmentType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSyncingQuotes, setIsSyncingQuotes] = useState(false);
  const [usdRate, setUsdRate] = useState<number>(5.18);
  const supabase = createClient();

  const isUsdAsset = (inv: { ticker?: string | null; currency?: string | null; name?: string }) => {
    if (inv.currency === 'USD') return true;
    const tick = (inv.ticker || '').toUpperCase().trim();
    if (['IVV', 'VXUS', 'TFLO', 'VOO', 'QQQ', 'VT', 'SCHD', 'SPY', 'DIA', 'IWM', 'AAPL', 'MSFT', 'TSLA', 'NVDA', 'AMZN', 'GOOGL', 'META'].includes(tick)) return true;
    return false;
  };

  const fetchTypes = useCallback(async () => {
    const { data, error } = await supabase
      .from('investment_types')
      .select('*')
      .order('name');

    if (error) throw error;
    setTypes(data || []);
  }, [supabase]);

  const fetchInvestments = useCallback(async () => {
    const { data, error } = await supabase
      .from('investments')
      .select(`
        *,
        investment_type:investment_types(*),
        investment_entries(*)
      `)
      .order('name');

    if (error) throw error;
    
    const mapped = (data || []).map((t: any) => {
      const isUsd = t.currency === 'USD' || ['IVV', 'VXUS', 'TFLO', 'VOO', 'QQQ', 'VT', 'SCHD'].includes((t.ticker || '').toUpperCase());
      const rawEntries = Array.isArray(t.investment_entries) ? t.investment_entries : [];
      const totalEarnings = rawEntries
        .filter((e: any) => e.type === 'rendimento')
        .reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);

      const qty = Number(t.quantity) || 0;
      const avgPrice = Number(t.average_price) || 0;
      const dbTotalInvested = Number(t.total_invested) || 0;
      const calculatedInvested = (qty > 0 && avgPrice > 0) ? Number((qty * avgPrice).toFixed(2)) : 0;
      const totalInvested = dbTotalInvested > 0 ? dbTotalInvested : calculatedInvested;

      return {
        ...t,
        quantity: qty,
        average_price: avgPrice,
        current_price: Number(t.current_price) || 0,
        current_balance: Number(t.current_balance) || 0,
        total_invested: totalInvested,
        total_earnings: Number(totalEarnings.toFixed(2)),
        entries: rawEntries.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()),
        currency: isUsd ? 'USD' : (t.currency || 'BRL'),
        investment_type: Array.isArray(t.investment_type) ? t.investment_type[0] : t.investment_type
      };
    }) as Investment[];
    setInvestments(mapped);
  }, [supabase]);

  const refreshData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([fetchTypes(), fetchInvestments()]);
    } catch (err: any) {
      console.error('Error fetching investments data:', err);
      setError(err.message || 'Erro ao carregar investimentos');
    } finally {
      setLoading(false);
    }
  }, [fetchTypes, fetchInvestments]);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  // Sync real-time stock and FII prices from B3 & USD assets
  const syncLiveQuotes = useCallback(async (customList?: Investment[]) => {
    const listToSync = customList || investments;
    const tickers = listToSync
      .map(i => i.ticker || (i.name.match(/^[A-Z]{4,5}\d{1,3}[A-Z]?$/i) ? i.name : ''))
      .filter(Boolean);

    if (tickers.length === 0) return;

    setIsSyncingQuotes(true);
    try {
      const res = await fetch('/api/stocks/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tickers })
      });

      if (res.ok) {
        const { quotes, usdRate: fetchedUsdRate } = await res.json();
        if (fetchedUsdRate && fetchedUsdRate > 0) {
          setUsdRate(fetchedUsdRate);
        }

        if (quotes && Object.keys(quotes).length > 0) {
          setInvestments(prev =>
            prev.map(inv => {
              const sym = (inv.ticker || inv.name).toUpperCase();
              const quote = quotes[sym];
              if (quote && quote.price > 0) {
                const qty = Number(inv.quantity) || 1;
                const newBalance = qty * quote.price;
                const isQuoteUsd = quote.currency === 'USD' || isUsdAsset(inv);
                return {
                  ...inv,
                  currency: isQuoteUsd ? 'USD' : (inv.currency || 'BRL'),
                  current_price: quote.price,
                  current_balance: newBalance > 0 ? Number(newBalance.toFixed(2)) : inv.current_balance
                };
              }
              return inv;
            })
          );
        }
      }
    } catch (err) {
      console.warn('Erro ao sincronizar cotações em tempo real:', err);
    } finally {
      setIsSyncingQuotes(false);
    }
  }, [investments]);

  const addInvestment = async (input: {
    name: string;
    ticker?: string;
    type_id: string;
    currency?: 'BRL' | 'USD' | string;
    institution?: string;
    quantity?: number;
    unit_price?: number;
    fees?: number;
    initial_amount?: number;
    date?: string;
    due_date?: string;
    plan_type?: string | null;
    tax_regime?: string | null;
    notes?: string;
  }) => {
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: profile } = await supabase
        .from('profiles')
        .select('family_id')
        .eq('id', user.id)
        .single() as any;

      if (!profile) throw new Error('Perfil não encontrado');

      const totalCalculated = (input.quantity && input.unit_price)
        ? (input.quantity * input.unit_price) + (input.fees || 0)
        : (input.initial_amount || 0);

      const avgPrice = input.unit_price || (input.quantity && input.quantity > 0 ? totalCalculated / input.quantity : 0);

      const cleanTicker = input.ticker ? input.ticker.toUpperCase().trim() : null;
      const isUsd = input.currency === 'USD' || (cleanTicker && ['IVV', 'VXUS', 'TFLO', 'VOO', 'QQQ', 'VT', 'SCHD'].includes(cleanTicker));
      const currency = isUsd ? 'USD' : (input.currency || 'BRL');

      const { data: newInv, error: invError } = await (supabase
        .from('investments')
        .insert({
          family_id: profile.family_id,
          user_id: user.id,
          type_id: input.type_id,
          name: input.name,
          ticker: cleanTicker,
          currency,
          quantity: input.quantity || 0,
          average_price: avgPrice,
          current_price: input.unit_price || avgPrice,
          plan_type: input.plan_type || null,
          tax_regime: input.tax_regime || null,
          institution: input.institution || null,
          due_date: input.due_date || null,
          notes: input.notes || null
        } as any)
        .select('id')
        .single() as any);

      if (invError) throw invError;

      if (totalCalculated > 0) {
        const { error: entryError } = await (supabase
          .from('investment_entries')
          .insert({
            investment_id: newInv.id,
            user_id: user.id,
            type: 'aporte',
            amount: totalCalculated,
            currency,
            quantity: input.quantity || null,
            unit_price: input.unit_price || null,
            fees: input.fees || 0,
            date: input.date || new Date().toISOString().split('T')[0],
            notes: input.notes || 'Aporte Inicial'
          } as any) as any);

        if (entryError) throw entryError;
      }

      await refreshData();
      return true;
    } catch (err: any) {
      console.error('Error adding investment:', err);
      setError(err.message || 'Erro ao adicionar investimento');
      return false;
    }
  };

  const addInvestmentEntry = async (input: {
    investment_id: string;
    type: 'aporte' | 'resgate' | 'rendimento';
    amount?: number;
    currency?: 'BRL' | 'USD' | string;
    quantity?: number;
    unit_price?: number;
    fees?: number;
    date: string;
    notes?: string;
  }) => {
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const finalAmount = (input.quantity && input.unit_price)
        ? (input.quantity * input.unit_price) + (input.fees || 0)
        : (input.amount || 0);

      if (finalAmount <= 0) throw new Error('Valor inválido para movimentação');

      const parentInv = investments.find(i => i.id === input.investment_id);
      const currency = input.currency || parentInv?.currency || 'BRL';

      const { error } = await (supabase
        .from('investment_entries')
        .insert({
          investment_id: input.investment_id,
          user_id: user.id,
          type: input.type,
          amount: finalAmount,
          currency,
          quantity: input.quantity || null,
          unit_price: input.unit_price || null,
          fees: input.fees || 0,
          date: input.date,
          notes: input.notes || null
        } as any) as any);

      if (error) throw error;

      await refreshData();
      return true;
    } catch (err: any) {
      console.error('Error adding entry:', err);
      setError(err.message || 'Erro ao registrar movimentação');
      return false;
    }
  };

  const updateInvestment = async (
    id: string,
    input: {
      name?: string;
      ticker?: string;
      type_id?: string;
      currency?: 'BRL' | 'USD' | string;
      institution?: string;
      due_date?: string | null;
      plan_type?: string | null;
      tax_regime?: string | null;
      notes?: string;
    }
  ) => {
    setError(null);
    try {
      const payload: any = {};
      if (input.name !== undefined) payload.name = input.name;
      if (input.ticker !== undefined) payload.ticker = input.ticker ? input.ticker.toUpperCase().trim() : null;
      if (input.type_id !== undefined) payload.type_id = input.type_id;
      if (input.currency !== undefined) payload.currency = input.currency;
      if (input.institution !== undefined) payload.institution = input.institution || null;
      if (input.due_date !== undefined) payload.due_date = input.due_date || null;
      if (input.plan_type !== undefined) payload.plan_type = input.plan_type || null;
      if (input.tax_regime !== undefined) payload.tax_regime = input.tax_regime || null;
      if (input.notes !== undefined) payload.notes = input.notes || null;

      const { error } = await (supabase
        .from('investments') as any)
        .update(payload)
        .eq('id', id);

      if (error) throw error;
      await refreshData();
      return true;
    } catch (err: any) {
      console.error('Error updating investment:', err);
      setError(err.message || 'Erro ao atualizar investimento');
      return false;
    }
  };

  const deleteInvestment = async (id: string) => {
    setError(null);
    try {
      await (supabase.from('investment_entries') as any).delete().eq('investment_id', id);

      const { error } = await (supabase
        .from('investments') as any)
        .delete()
        .eq('id', id);

      if (error) throw error;
      await refreshData();
      return true;
    } catch (err: any) {
      console.error('Error deleting investment:', err);
      setError(err.message || 'Erro ao excluir investimento');
      return false;
    }
  };

  const clearAllInvestments = async (): Promise<boolean> => {
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: profile } = await supabase
        .from('profiles')
        .select('family_id')
        .eq('id', user.id)
        .single() as any;

      if (!profile) throw new Error('Perfil não encontrado');

      const invIds = investments.map(i => i.id);
      if (invIds.length > 0) {
        await (supabase.from('investment_entries') as any).delete().in('investment_id', invIds);
        await (supabase.from('investments') as any).delete().eq('family_id', profile.family_id);
      }

      await refreshData();
      return true;
    } catch (err: any) {
      console.error('Error clearing investments:', err);
      setError(err.message || 'Erro ao limpar carteira');
      return false;
    }
  };

  const resolveInvestmentTypeId = useCallback((rawType?: string, ticker?: string): string | null => {
    const t = (rawType || '').toLowerCase().trim();
    const tick = (ticker || '').toUpperCase().trim();
    const usdEtfs = ['IVV', 'VXUS', 'TFLO', 'VOO', 'QQQ', 'VT', 'SCHD', 'SPY', 'BND', 'VTI'];

    if (t.includes('intern') || (!t && usdEtfs.includes(tick))) {
      const match =
        types.find(it => it.name.toLowerCase().includes('intern')) ||
        types.find(it => it.name.toLowerCase().includes('etf'));
      if (match) return match.id;
    }

    if (t.includes('etf')) {
      const match =
        types.find(it => it.name.toLowerCase() === 'etfs') ||
        types.find(it => it.name.toLowerCase().includes('etf') && !it.name.toLowerCase().includes('intern')) ||
        types.find(it => it.name.toLowerCase().includes('etf'));
      if (match) return match.id;
    }

    if (t.includes('fii') || t.includes('imob')) {
      const match = types.find(it => it.name.toLowerCase().includes('fii'));
      if (match) return match.id;
    }

    if (t.includes('ação') || t.includes('acoes') || t.includes('ações') || t.includes('stock')) {
      const match = types.find(it => it.name.toLowerCase().includes('ações') || it.name.toLowerCase().includes('acoes'));
      if (match) return match.id;
    }

    if (t.includes('tesouro')) {
      const match = types.find(it => it.name.toLowerCase().includes('tesouro'));
      if (match) return match.id;
    }

    if (t.includes('cripto') || t.includes('crypto') || t.includes('bitcoin') || t.includes('btc') || t.includes('eth')) {
      const match = types.find(it => it.name.toLowerCase().includes('cripto'));
      if (match) return match.id;
    }

    if (t.includes('previd') || t.includes('pgbl') || t.includes('vgbl') || t.includes('prev') || t.includes('pension')) {
      const match = types.find(it => it.name.toLowerCase().includes('previd'));
      if (match) return match.id;
    }

    if (t.includes('renda fixa') || t.includes('cdb') || t.includes('lci') || t.includes('lca') || t.includes('cra') || t.includes('cri') || t.includes('fundo')) {
      const match = types.find(it => it.name.toLowerCase().includes('renda fixa'));
      if (match) return match.id;
    }

    if (!t) {
      if (tick.endsWith('11')) {
        const match = types.find(it => it.name.toLowerCase().includes('fii'));
        if (match) return match.id;
      }
      if (/^[A-Z]{4}\d[A-Z]?$/.test(tick)) {
        const match = types.find(it => it.name.toLowerCase().includes('ações') || it.name.toLowerCase().includes('acoes'));
        if (match) return match.id;
      }
    }

    return types[0]?.id || null;
  }, [types]);

  // Batch import from Investidor10 or AI Scan (legacy append mode)
  const batchImportInvestments = async (assets: {
    ticker?: string;
    name: string;
    type?: string;
    currency?: 'BRL' | 'USD';
    quantity: number;
    averagePrice: number;
    totalInvested: number;
    currentPrice?: number;
    currentBalance?: number;
    institution?: string;
  }[]): Promise<boolean> => {
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: profile } = await supabase
        .from('profiles')
        .select('family_id')
        .eq('id', user.id)
        .single() as any;

      if (!profile) throw new Error('Perfil não encontrado');

      for (const item of assets) {
        const resolvedTypeId = resolveInvestmentTypeId(item.type, item.ticker);
        const resolvedName = item.name || item.ticker || 'Novo Ativo';
        const total = item.totalInvested > 0 ? item.totalInvested : item.quantity * item.averagePrice;
        const avg = item.averagePrice > 0 ? item.averagePrice : (item.quantity > 0 ? total / item.quantity : 0);
        const cleanTicker = item.ticker ? item.ticker.toUpperCase().trim() : null;
        const isUsd = item.currency === 'USD' || (cleanTicker && ['IVV', 'VXUS', 'TFLO', 'VOO', 'QQQ', 'VT', 'SCHD'].includes(cleanTicker));
        const currency = isUsd ? 'USD' : (item.currency || 'BRL');

        // Check if investment with same ticker or name already exists in this family
        const existing = investments.find(
          i => (cleanTicker && i.ticker?.toUpperCase() === cleanTicker) ||
               i.name.toLowerCase() === resolvedName.toLowerCase()
        );

        if (existing) {
          // Add as a new entry
          await (supabase.from('investment_entries') as any).insert({
            investment_id: existing.id,
            user_id: user.id,
            type: 'aporte',
            amount: total,
            currency,
            quantity: item.quantity,
            unit_price: avg,
            fees: 0,
            date: new Date().toISOString().split('T')[0],
            notes: 'Importado do Investidor10'
          });
        } else {
          // Insert new investment
          const { data: newInv, error: insErr } = await (supabase
            .from('investments')
            .insert({
              family_id: profile.family_id,
              user_id: user.id,
              type_id: resolvedTypeId,
              name: resolvedName,
              ticker: cleanTicker,
              currency,
              quantity: item.quantity,
              average_price: avg,
              current_price: item.currentPrice || avg,
              institution: item.institution || (isUsd ? 'Internacional' : 'Investidor10'),
              notes: 'Importado do Investidor10'
            } as any)
            .select('id')
            .single() as any);

          if (!insErr && newInv) {
            await (supabase.from('investment_entries') as any).insert({
              investment_id: newInv.id,
              user_id: user.id,
              type: 'aporte',
              amount: total,
              currency,
              quantity: item.quantity,
              unit_price: avg,
              fees: 0,
              date: new Date().toISOString().split('T')[0],
              notes: 'Posição Inicial'
            });
          }
        }
      }

      await refreshData();
      return true;
    } catch (err: any) {
      console.error('Error batch importing investments:', err);
      setError(err.message || 'Erro ao importar carteira');
      return false;
    }
  };

  // Intelligent diff-based synchronization from Investidor10 / CSV / AI
  const syncInvestmentsFromImport = async (payload: SyncExecutionPayload): Promise<SyncExecutionResult> => {
    setError(null);
    let created = 0;
    let updated = 0;
    let removed = 0;
    let quotesRefreshed = 0;
    let skipped = 0;

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: profile } = await supabase
        .from('profiles')
        .select('family_id')
        .eq('id', user.id)
        .single() as any;

      if (!profile) throw new Error('Perfil não encontrado');

      const syncDate = payload.syncDate || new Date().toISOString().split('T')[0];

      if (payload.mode === 'append') {
        const ok = await batchImportInvestments(payload.items);
        return {
          success: ok,
          created: ok ? payload.items.filter(i => !i.existingId).length : 0,
          updated: ok ? payload.items.filter(i => Boolean(i.existingId)).length : 0,
          removed: 0,
          quotesRefreshed: 0,
          skipped: 0,
          error: ok ? undefined : 'Erro ao importar ativos no modo somar.'
        };
      }

      const insertNewAsset = async (item: SyncDiffItem) => {
        const resolvedTypeId = resolveInvestmentTypeId(item.type, item.ticker);
        const resolvedName = item.name || item.ticker || 'Novo Ativo';
        const total = item.totalInvested > 0 ? Number(item.totalInvested.toFixed(2)) : Number((item.quantity * item.averagePrice).toFixed(2));
        const avg = item.averagePrice > 0 ? item.averagePrice : (item.quantity > 0 ? total / item.quantity : 0);
        const cleanTicker = item.ticker ? item.ticker.toUpperCase().trim() : null;
        const isUsd = item.currency === 'USD' || (cleanTicker && ['IVV', 'VXUS', 'TFLO', 'VOO', 'QQQ', 'VT', 'SCHD'].includes(cleanTicker));
        const currency = isUsd ? 'USD' : (item.currency || 'BRL');

        const { data: newInv, error: insErr } = await (supabase
          .from('investments')
          .insert({
            family_id: profile.family_id,
            user_id: user.id,
            type_id: resolvedTypeId,
            name: resolvedName,
            ticker: cleanTicker,
            currency,
            quantity: item.quantity,
            average_price: avg,
            current_price: item.currentPrice || avg,
            current_balance: item.currentBalance || total,
            total_invested: total,
            institution: item.institution || (isUsd ? 'Internacional' : 'Investidor10'),
            notes: 'Importado do Investidor10'
          } as any)
          .select('id')
          .single() as any);

        if (insErr) throw insErr;

        if (newInv && total > 0) {
          const { error: entryErr } = await (supabase.from('investment_entries') as any).insert({
            investment_id: newInv.id,
            user_id: user.id,
            type: 'aporte',
            amount: total,
            currency,
            quantity: item.quantity,
            unit_price: avg,
            fees: 0,
            date: syncDate,
            notes: 'Posição Inicial (Investidor10)'
          });
          if (entryErr) throw entryErr;
        }

        if (newInv && (item.currentPrice || item.currentBalance)) {
          const marketPatch: Record<string, any> = {};
          if (item.currentPrice && item.currentPrice > 0) marketPatch.current_price = item.currentPrice;
          if (item.currentBalance && item.currentBalance > 0) marketPatch.current_balance = item.currentBalance;
          if (Object.keys(marketPatch).length > 0) {
            await (supabase.from('investments') as any).update(marketPatch).eq('id', newInv.id);
          }
        }

        created++;
      };

      const reconcileExistingPosition = async (item: SyncDiffItem, existing: Investment) => {
        const total = item.totalInvested > 0 ? Number(item.totalInvested.toFixed(2)) : Number((item.quantity * item.averagePrice).toFixed(2));
        const avg = item.averagePrice > 0 ? item.averagePrice : (item.quantity > 0 ? total / item.quantity : 0);
        const currency = existing.currency || item.currency || 'BRL';

        // Preserve all dividend/rendimento entries; replace only aporte/resgate entries
        const { error: delErr } = await (supabase.from('investment_entries') as any)
          .delete()
          .eq('investment_id', existing.id)
          .in('type', ['aporte', 'resgate']);

        if (delErr) throw delErr;

        if (total > 0) {
          const prevQty = item.existingQuantity !== undefined ? item.existingQuantity : (Number(existing.quantity) || 0);
          const { error: entryErr } = await (supabase.from('investment_entries') as any).insert({
            investment_id: existing.id,
            user_id: user.id,
            type: 'aporte',
            amount: total,
            currency,
            quantity: item.quantity,
            unit_price: avg,
            fees: 0,
            date: syncDate,
            notes: `Posição atualizada via Investidor10 (${prevQty} → ${item.quantity})`
          });
          if (entryErr) throw entryErr;
        }

        const invPatch: Record<string, any> = {
          quantity: item.quantity,
          average_price: avg,
          total_invested: total
        };
        if (item.currentPrice && item.currentPrice > 0) invPatch.current_price = item.currentPrice;
        if (item.currentBalance && item.currentBalance > 0) invPatch.current_balance = item.currentBalance;

        const { error: updErr } = await (supabase.from('investments') as any)
          .update(invPatch)
          .eq('id', existing.id);

        if (updErr) throw updErr;
        updated++;
      };

      for (const item of payload.items) {
        if (item.action === 'unchanged') {
          skipped++;
          continue;
        }

        const existing = item.existingId ? investments.find(i => i.id === item.existingId) : undefined;

        if (item.action === 'new' || !existing) {
          await insertNewAsset(item);
          continue;
        }

        const total = item.totalInvested > 0 ? Number(item.totalInvested.toFixed(2)) : Number((item.quantity * item.averagePrice).toFixed(2));
        const avg = item.averagePrice > 0 ? item.averagePrice : (item.quantity > 0 ? total / item.quantity : 0);
        const currency = existing.currency || item.currency || 'BRL';

        if (item.action === 'aporte') {
          const hasResgateEntries = (existing.entries || []).some(e => e.type === 'resgate');
          if (!hasResgateEntries && item.deltaTotalInvested > 0.01) {
            const { error: entryErr } = await (supabase.from('investment_entries') as any).insert({
              investment_id: existing.id,
              user_id: user.id,
              type: 'aporte',
              amount: Number(item.deltaTotalInvested.toFixed(2)),
              currency,
              quantity: item.deltaQuantity > 0 ? Number(item.deltaQuantity.toFixed(8)) : 0,
              unit_price: item.impliedUnitPrice && item.impliedUnitPrice > 0 ? item.impliedUnitPrice : avg,
              fees: 0,
              date: syncDate,
              notes: 'Aporte sincronizado (Investidor10)'
            });
            if (entryErr) throw entryErr;

            const marketPatch: Record<string, any> = {};
            if (item.currentPrice && item.currentPrice > 0) marketPatch.current_price = item.currentPrice;
            if (item.currentBalance && item.currentBalance > 0) marketPatch.current_balance = item.currentBalance;
            if (Object.keys(marketPatch).length > 0) {
              await (supabase.from('investments') as any).update(marketPatch).eq('id', existing.id);
            }
            updated++;
          } else {
            await reconcileExistingPosition(item, existing);
          }
        } else {
          // 'resgate' or 'ajuste'
          await reconcileExistingPosition(item, existing);
        }
      }

      // Silent market price/balance refresh for unchanged items
      for (const item of payload.unchangedQuotes || []) {
        if (!item.existingId) continue;
        const marketPatch: Record<string, any> = {};
        if (item.currentPrice && item.currentPrice > 0) marketPatch.current_price = item.currentPrice;
        if (item.currentBalance && item.currentBalance > 0) marketPatch.current_balance = item.currentBalance;
        if (Object.keys(marketPatch).length > 0) {
          const { error: quoteErr } = await (supabase.from('investments') as any)
            .update(marketPatch)
            .eq('id', item.existingId);
          if (!quoteErr) {
            quotesRefreshed++;
          }
        }
      }

      // Opt-in removal for assets explicitly checked by user
      for (const idToRemove of payload.removeIds || []) {
        await (supabase.from('investment_entries') as any).delete().eq('investment_id', idToRemove);
        const { error: delErr } = await (supabase.from('investments') as any).delete().eq('id', idToRemove);
        if (!delErr) {
          removed++;
        }
      }

      await refreshData();
      return {
        success: true,
        created,
        updated,
        removed,
        quotesRefreshed,
        skipped
      };
    } catch (err: any) {
      console.error('Error syncing investments:', err);
      const msg = err.message || 'Erro ao sincronizar carteira';
      setError(msg);
      return {
        success: false,
        created,
        updated,
        removed,
        quotesRefreshed,
        skipped,
        error: msg
      };
    }
  };

  // Batch import dividends / proventos from Investidor10, CSV or text
  const batchImportDividends = async (dividends: {
    ticker?: string;
    name?: string;
    amount: number;
    date?: string;
    notes?: string;
    type?: string;
  }[]): Promise<{ success: boolean; count: number; error?: string }> => {
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      let importedCount = 0;
      for (const item of dividends) {
        if (!item.amount || item.amount <= 0) continue;
        const cleanTicker = (item.ticker || '').trim().toUpperCase();
        const cleanName = (item.name || '').trim().toLowerCase();

        // Match with existing investment in portfolio
        const targetInv = investments.find(inv => {
          if (cleanTicker && inv.ticker?.trim().toUpperCase() === cleanTicker) return true;
          if (cleanName && inv.name.trim().toLowerCase() === cleanName) return true;
          return false;
        });

        if (!targetInv) continue;

        const { error: insErr } = await (supabase.from('investment_entries') as any).insert({
          investment_id: targetInv.id,
          user_id: user.id,
          type: 'rendimento',
          amount: Number(item.amount.toFixed(2)),
          currency: targetInv.currency || 'BRL',
          date: item.date || new Date().toISOString().split('T')[0],
          notes: item.notes || (item.type ? `Provento: ${item.type}` : 'Rendimento / Dividendo')
        });

        if (!insErr) {
          importedCount++;
        }
      }

      await refreshData();
      return { success: true, count: importedCount };
    } catch (err: any) {
      console.error('Error batch importing dividends:', err);
      setError(err.message || 'Erro ao importar proventos');
      return { success: false, count: 0, error: err.message };
    }
  };

  const deleteInvestmentEntry = async (entryId: string): Promise<boolean> => {
    setError(null);
    try {
      const { error } = await (supabase.from('investment_entries') as any).delete().eq('id', entryId);
      if (error) throw error;
      await refreshData();
      return true;
    } catch (err: any) {
      console.error('Error deleting entry:', err);
      setError(err.message || 'Erro ao remover lançamento');
      return false;
    }
  };

  return {
    investments,
    types,
    loading,
    error,
    isSyncingQuotes,
    usdRate,
    refreshData,
    syncLiveQuotes,
    addInvestment,
    updateInvestment,
    deleteInvestment,
    clearAllInvestments,
    addInvestmentEntry,
    deleteInvestmentEntry,
    batchImportInvestments,
    syncInvestmentsFromImport,
    batchImportDividends
  };
}

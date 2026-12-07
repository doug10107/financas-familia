'use client';

import React, { useState, useRef } from 'react';
import Papa from 'papaparse';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Icon } from '@/components/ui/Icon';
import { Badge } from '@/components/ui/Badge';
import { Investment, InvestmentType } from '@/hooks/useInvestments';
import {
  computeSyncPlan,
  evaluateDiffItem,
  MissingPortfolioAsset,
  normalizeCsvHeader,
  ParsedImportAsset,
  parseNumberInput,
  processInvestidor10Rows,
  SyncAction,
  SyncDiffItem,
  SyncExecutionPayload,
  SyncExecutionResult
} from '@/lib/investments/investidor10Sync';

interface ImportInvestmentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  types: InvestmentType[];
  existingInvestments: Investment[];
  usdRate?: number;
  onSyncAssets: (payload: SyncExecutionPayload) => Promise<SyncExecutionResult>;
}

const ACTION_BADGE_MAP: Record<SyncAction, { label: string; color: 'green' | 'blue' | 'yellow' | 'gray' }> = {
  new: { label: 'Novo', color: 'green' },
  aporte: { label: '+Aporte', color: 'blue' },
  resgate: { label: 'Venda parcial', color: 'yellow' },
  ajuste: { label: 'Ajuste PM', color: 'yellow' },
  unchanged: { label: 'Sem alteração', color: 'gray' }
};

export function ImportInvestmentsModal({
  isOpen,
  onClose,
  existingInvestments,
  usdRate = 5.18,
  onSyncAssets
}: ImportInvestmentsModalProps) {
  const [activeTab, setActiveTab] = useState<'csv' | 'text'>('csv');
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Review & Sync state
  const [step, setStep] = useState<'input' | 'review'>('input');
  const [syncMode, setSyncMode] = useState<'sync' | 'append'>('sync');
  const [syncDate, setSyncDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [diffItems, setDiffItems] = useState<SyncDiffItem[]>([]);
  const [missingAssets, setMissingAssets] = useState<MissingPortfolioAsset[]>([]);
  const [showUnchanged, setShowUnchanged] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const resetState = () => {
    setFile(null);
    setRawText('');
    setIsProcessing(false);
    setErrorMessage(null);
    setStep('input');
    setSyncMode('sync');
    setSyncDate(new Date().toISOString().split('T')[0]);
    setDiffItems([]);
    setMissingAssets([]);
    setShowUnchanged(false);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const formatCurrency = (val: number, currency: 'BRL' | 'USD' = 'BRL') => {
    if (currency === 'USD') {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(val);
    }
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
  };

  const formatQuantity = (qty: number) => {
    if (!qty) return '0';
    if (Math.abs(qty) < 1) {
      return qty.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 8 });
    }
    return qty.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
  };

  const applyParsedAssetsToReview = (parsed: ParsedImportAsset[]) => {
    const plan = computeSyncPlan(parsed, existingInvestments);
    const totalChanges =
      plan.summary.newCount +
      plan.summary.aporteCount +
      plan.summary.resgateCount +
      plan.summary.ajusteCount;

    setDiffItems(plan.items);
    setMissingAssets(plan.missing);
    setSyncMode('sync');
    setShowUnchanged(totalChanges === 0 && plan.summary.unchangedCount > 0);
    setStep('review');
  };

  // CSV Parser for pasted text
  const parseCSVString = (csvContent: string) => {
    Papa.parse(csvContent, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
      transformHeader: normalizeCsvHeader,
      complete: (results) => {
        try {
          const rows = results.data as Record<string, any>[];
          if (!rows || rows.length === 0) {
            throw new Error('Nenhum dado encontrado no texto / CSV.');
          }

          const parsed = processInvestidor10Rows(rows);
          if (parsed.length === 0) {
            throw new Error('Não foi possível identificar as colunas de ativos.');
          }

          applyParsedAssetsToReview(parsed);
          setIsProcessing(false);
        } catch (err: any) {
          console.error('Erro no parse CSV:', err);
          setErrorMessage(err.message || 'Erro ao ler arquivo CSV.');
          setIsProcessing(false);
        }
      },
      error: (err: any) => {
        console.error('Erro PapaParse:', err);
        setErrorMessage('Erro ao processar o arquivo CSV.');
        setIsProcessing(false);
      }
    });
  };

  const parseCSV = (csvFile: File) => {
    Papa.parse(csvFile, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
      transformHeader: normalizeCsvHeader,
      complete: (results) => {
        try {
          const rows = results.data as Record<string, any>[];
          if (!rows || rows.length === 0) {
            throw new Error('Nenhum dado encontrado no arquivo CSV.');
          }

          const parsed = processInvestidor10Rows(rows);
          if (parsed.length === 0) {
            throw new Error('Não foi possível identificar as colunas de ativos no arquivo CSV.');
          }

          applyParsedAssetsToReview(parsed);
          setIsProcessing(false);
        } catch (err: any) {
          console.error('Erro no parse do CSV:', err);
          setErrorMessage(err.message || 'Erro ao ler arquivo CSV.');
          setIsProcessing(false);
        }
      },
      error: (err) => {
        console.error('Erro PapaParse:', err);
        setErrorMessage('Erro ao processar o arquivo CSV.');
        setIsProcessing(false);
      }
    });
  };

  const mapAiAssets = (assets: any[]): ParsedImportAsset[] => {
    return assets.map((a: any, idx: number) => {
      const qty = Number(a.quantity) > 0 ? Number(a.quantity) : 1;
      const avg = Number(a.averagePrice) >= 0 ? Number(a.averagePrice) : 0;
      const total = Number(a.totalInvested) > 0 ? Number(a.totalInvested) : Number((qty * avg).toFixed(2));
      return {
        tempId: a.id || `ai-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        ticker: String(a.ticker || '').toUpperCase().trim(),
        name: String(a.name || a.ticker || `Ativo ${idx + 1}`).trim(),
        type: String(a.type || 'Ações'),
        quantity: Number(qty.toFixed(8)),
        averagePrice: Number(avg.toFixed(4)),
        totalInvested: Number(total.toFixed(2)),
        currentPrice: a.currentPrice ? Number(a.currentPrice) : undefined,
        currentBalance: a.currentBalance ? Number(a.currentBalance) : undefined,
        institution: a.institution || 'Investidor10',
        currency: a.currency === 'USD' ? 'USD' : 'BRL'
      };
    });
  };

  const handleProcess = async () => {
    setErrorMessage(null);

    if (activeTab === 'csv') {
      if (!file) {
        setErrorMessage('Por favor, selecione um arquivo CSV exportado do Investidor10 ou da sua corretora.');
        return;
      }

      setIsProcessing(true);
      if (file.name.endsWith('.csv') || file.type.includes('csv') || file.type.includes('text')) {
        parseCSV(file);
      } else {
        const formData = new FormData();
        formData.append('file', file);
        try {
          const res = await fetch('/api/ai/scan-investments', {
            method: 'POST',
            body: formData
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro na análise com IA');
          if (!data.assets || data.assets.length === 0) throw new Error('Nenhum ativo encontrado no arquivo.');

          applyParsedAssetsToReview(mapAiAssets(data.assets));
        } catch (err: any) {
          setErrorMessage(err.message || 'Erro ao processar com IA.');
        } finally {
          setIsProcessing(false);
        }
      }
    } else {
      if (!rawText.trim()) {
        setErrorMessage('Por favor, cole o texto da tabela do Investidor10 ou do seu relatório.');
        return;
      }

      setIsProcessing(true);

      // First try deterministic CSV/TSV table parsing if text contains delimiters (; or \t or ,)
      const trimmed = rawText.trim();
      const firstLine = trimmed.split('\n')[0] || '';
      const isDelimitedTable = (
        (firstLine.includes(';') || firstLine.includes('\t') || firstLine.includes(',')) &&
        (firstLine.toLowerCase().includes('ativo') || firstLine.toLowerCase().includes('ticker') || firstLine.toLowerCase().includes('preço') || firstLine.toLowerCase().includes('quant'))
      );

      if (isDelimitedTable) {
        try {
          parseCSVString(rawText);
          return;
        } catch (e) {
          console.warn('Falha no parse direto de texto delimitado, tentando IA...', e);
        }
      }

      // Fallback to AI Scan
      try {
        const res = await fetch('/api/ai/scan-investments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: rawText })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro na análise com IA');
        if (!data.assets || data.assets.length === 0) throw new Error('Nenhum ativo encontrado no texto.');

        applyParsedAssetsToReview(mapAiAssets(data.assets));
      } catch (err: any) {
        setErrorMessage(err.message || 'Erro ao processar texto com IA.');
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const handleModeChange = (nextMode: 'sync' | 'append') => {
    setSyncMode(nextMode);
    setDiffItems(prev =>
      prev.map(item => ({
        ...item,
        selected: nextMode === 'append' ? true : item.action !== 'unchanged'
      }))
    );
  };

  const handleToggleSelectAll = () => {
    if (syncMode === 'sync') {
      const actionable = diffItems.filter(a => a.action !== 'unchanged');
      if (actionable.length === 0) return;
      const allActionableSelected = actionable.every(a => a.selected);
      setDiffItems(prev =>
        prev.map(a => (a.action === 'unchanged' ? a : { ...a, selected: !allActionableSelected }))
      );
    } else {
      const allSelected = diffItems.every(a => a.selected);
      setDiffItems(prev => prev.map(a => ({ ...a, selected: !allSelected })));
    }
  };

  const handleAssetFieldChange = (tempId: string, field: keyof ParsedImportAsset, value: any) => {
    setDiffItems(prev =>
      prev.map(item => {
        if (item.tempId !== tempId) return item;

        const updatedAsset: ParsedImportAsset = {
          tempId: item.tempId,
          ticker: item.ticker,
          name: item.name,
          type: item.type,
          quantity: item.quantity,
          averagePrice: item.averagePrice,
          totalInvested: item.totalInvested,
          currentPrice: item.currentPrice,
          currentBalance: item.currentBalance,
          institution: item.institution,
          currency: item.currency
        };

        if (field === 'quantity') {
          const q = parseNumberInput(value);
          updatedAsset.quantity = q;
          updatedAsset.totalInvested = Number((q * item.averagePrice).toFixed(2));
        } else if (field === 'averagePrice') {
          const p = parseNumberInput(value);
          updatedAsset.averagePrice = p;
          updatedAsset.totalInvested = Number((item.quantity * p).toFixed(2));
        } else {
          (updatedAsset as any)[field] = value;
        }

        const existingMatch = item.existingId
          ? existingInvestments.find(inv => inv.id === item.existingId)
          : undefined;

        const recomputed = evaluateDiffItem(updatedAsset, existingMatch);
        return {
          ...recomputed,
          selected: syncMode === 'append' ? item.selected : recomputed.action !== 'unchanged'
        };
      })
    );
  };

  const handleDeleteAsset = (tempId: string) => {
    setDiffItems(prev => prev.filter(a => a.tempId !== tempId));
  };

  const handleToggleMissingRemove = (investmentId: string) => {
    setMissingAssets(prev =>
      prev.map(m =>
        m.investmentId === investmentId ? { ...m, removeSelected: !m.removeSelected } : m
      )
    );
  };

  const selectedItems = diffItems.filter(a => a.selected);
  const unchangedItems = diffItems.filter(a => a.action === 'unchanged');
  const selectedRemoveIds =
    syncMode === 'sync'
      ? missingAssets.filter(m => m.removeSelected).map(m => m.investmentId)
      : [];

  const handleConfirmImport = async () => {
    if (syncMode === 'append' && selectedItems.length === 0) {
      setErrorMessage('Selecione ao menos 1 ativo para importar.');
      return;
    }

    if (
      syncMode === 'sync' &&
      selectedItems.length === 0 &&
      selectedRemoveIds.length === 0 &&
      unchangedItems.length === 0
    ) {
      setErrorMessage('Nenhuma alteração ou cotação para aplicar.');
      return;
    }

    setIsProcessing(true);
    setErrorMessage(null);

    const result = await onSyncAssets({
      items: selectedItems,
      unchangedQuotes: syncMode === 'sync' ? unchangedItems : [],
      removeIds: selectedRemoveIds,
      mode: syncMode,
      syncDate
    });

    setIsProcessing(false);

    if (result.success) {
      handleClose();
    } else {
      setErrorMessage(result.error || 'Erro ao salvar os investimentos no banco de dados.');
    }
  };

  // Counts for summary
  const newCount = diffItems.filter(i => i.action === 'new').length;
  const aporteCount = diffItems.filter(i => i.action === 'aporte').length;
  const changesCount = diffItems.filter(i => i.action === 'resgate' || i.action === 'ajuste').length;
  const unchangedCount = unchangedItems.length;

  const visibleItems =
    syncMode === 'sync' && !showUnchanged
      ? diffItems.filter(i => i.action !== 'unchanged')
      : diffItems;

  const hasUsdInSelected = selectedItems.some(a => a.currency === 'USD');
  const totalSummaryBrl = selectedItems.reduce((acc, a) => {
    const val =
      syncMode === 'sync' && a.action === 'aporte'
        ? Math.max(0, a.deltaTotalInvested)
        : a.totalInvested || a.quantity * a.averagePrice;
    return acc + (a.currency === 'USD' ? val * usdRate : val);
  }, 0);

  const selectedChangesCount = selectedItems.length + selectedRemoveIds.length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      size="2xl"
      title={step === 'input' ? 'Sincronizar Carteira (Investidor10 / B3 / Corretora)' : 'Conferir Sincronização da Carteira'}
    >
      <div className="space-y-4">
        {errorMessage && (
          <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <Icon name="error" size="sm" className="text-red-500 shrink-0 mt-0.5" />
            <p className="font-semibold">{errorMessage}</p>
          </div>
        )}

        {step === 'input' && (
          <div className="space-y-4">
            {/* Tabs */}
            <div className="flex bg-gray-100 dark:bg-gray-800 p-1 rounded-xl gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('csv')}
                className={`flex-1 py-2 px-3 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                  activeTab === 'csv'
                    ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <Icon name="table_chart" size="sm" /> Planilha / CSV (Investidor10)
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('text')}
                className={`flex-1 py-2 px-3 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                  activeTab === 'text'
                    ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <Icon name="auto_awesome" size="sm" /> Colar Texto / IA
              </button>
            </div>

            {/* TAB CSV */}
            {activeTab === 'csv' && (
              <div className="space-y-3">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      setFile(e.target.files[0]);
                      setErrorMessage(null);
                    }
                  }}
                  accept=".csv,.xlsx,.xls,text/csv,text/plain"
                  className="hidden"
                />

                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-blue-500 rounded-2xl p-6 text-center cursor-pointer transition-colors bg-gray-50/50 dark:bg-gray-800/30 group"
                >
                  {file ? (
                    <div className="space-y-2">
                      <div className="w-12 h-12 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 rounded-2xl flex items-center justify-center mx-auto">
                        <Icon name="description" size="md" />
                      </div>
                      <p className="text-xs font-bold text-gray-800 dark:text-gray-200">{file.name}</p>
                      <p className="text-[11px] text-gray-500">{(file.size / 1024).toFixed(1)} KB • Clique para trocar</p>
                    </div>
                  ) : (
                    <div className="space-y-2 py-4">
                      <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 rounded-2xl flex items-center justify-center mx-auto group-hover:scale-110 transition-transform">
                        <Icon name="upload_file" size="md" />
                      </div>
                      <p className="text-sm font-bold text-gray-800 dark:text-gray-200">
                        Carregar Arquivo CSV do Investidor10
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Exporte sua carteira atualizada no Investidor10 — detectamos novos aportes e mudanças automaticamente sem duplicar
                      </p>
                    </div>
                  )}
                </div>

                <div className="bg-blue-50/50 dark:bg-blue-950/20 p-3 rounded-xl border border-blue-100 dark:border-blue-900/30 flex items-start gap-2">
                  <Icon name="info" size="sm" className="text-blue-500 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-blue-800 dark:text-blue-200 leading-relaxed">
                    <strong>Sincronização Inteligente:</strong> Seus proventos, notas e configurações permanecem intactos. Ativos sem mudanças têm apenas a cotação atualizada, e aportes do mês são lançados apenas pela diferença.
                  </p>
                </div>
              </div>
            )}

            {/* TAB TEXT */}
            {activeTab === 'text' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                    Copie e cole a tabela (ou CSV) do Investidor10 / relatório:
                  </label>
                  <textarea
                    rows={6}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Exemplo:&#10;Tipo de ativo;Ativo;Quant.;Preço Médio;Preço Atual;Saldo&#10;Ações;CMIG4;43;R$ 10,72;R$ 11,20;R$ 481,60"
                    className="w-full text-xs font-mono p-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex justify-end gap-3 pt-3 border-t border-gray-100 dark:border-gray-800">
              <Button type="button" variant="ghost" onClick={handleClose}>
                Cancelar
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={handleProcess}
                disabled={isProcessing}
                className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
              >
                {isProcessing ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Comparando...
                  </>
                ) : (
                  <>
                    <Icon name="sync" size="sm" /> Analisar e Comparar Carteira
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2: REVIEW DIFF */}
        {step === 'review' && (
          <div className="space-y-4">
            {/* Sync Mode + Date Row */}
            <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
              {existingInvestments.length > 0 ? (
                <div className="flex bg-gray-100 dark:bg-gray-800 p-1 rounded-xl gap-1 flex-1">
                  <button
                    type="button"
                    onClick={() => handleModeChange('sync')}
                    className={`flex-1 py-1.5 px-2.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                      syncMode === 'sync'
                        ? 'bg-white dark:bg-gray-700 text-emerald-600 dark:text-emerald-400 shadow-sm'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon name="sync" size="sm" /> Sincronização Inteligente
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeChange('append')}
                    className={`flex-1 py-1.5 px-2.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                      syncMode === 'append'
                        ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon name="add_circle" size="sm" /> Somar como novos aportes
                  </button>
                </div>
              ) : (
                <div className="text-xs text-gray-500 dark:text-gray-400 font-medium">
                  Primeira importação detectada — todos os ativos serão criados.
                </div>
              )}

              <div className="flex items-center gap-2 shrink-0">
                <label className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 whitespace-nowrap">
                  Data do aporte:
                </label>
                <input
                  type="date"
                  value={syncDate}
                  onChange={(e) => setSyncDate(e.target.value)}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>
            </div>

            {/* Summary Bar */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center bg-gray-50 dark:bg-gray-800/60 p-3 rounded-xl gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 mr-1"
                >
                  <Icon name="select_all" size="sm" />
                  Marcar / Desmarcar
                </button>
                {newCount > 0 && <Badge color="green">{newCount} Novos</Badge>}
                {aporteCount > 0 && <Badge color="blue">{aporteCount} Aportes</Badge>}
                {changesCount > 0 && <Badge color="yellow">{changesCount} Ajustes/Vendas</Badge>}
                {unchangedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowUnchanged(v => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white bg-gray-200/70 dark:bg-gray-700/70 px-2.5 py-0.5 rounded-full transition-colors"
                  >
                    {showUnchanged ? `Ocultar sem alteração (${unchangedCount})` : `Mostrar sem alteração (${unchangedCount})`}
                  </button>
                )}
              </div>

              <div className="text-right shrink-0">
                <span className="text-[10px] text-gray-500 uppercase block font-bold">
                  {syncMode === 'sync' ? 'Novos Aportes / Entradas (BRL)' : 'Total a Importar (BRL)'}
                </span>
                <span className="text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(totalSummaryBrl, 'BRL')}
                </span>
                {hasUsdInSelected && (
                  <span className="text-[10px] text-gray-400 block">
                    Inclui ativos em US$ (câmbio R$ {usdRate.toFixed(2)})
                  </span>
                )}
              </div>
            </div>

            {/* List of diff items */}
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {visibleItems.length === 0 ? (
                <div className="p-6 text-center rounded-xl border border-dashed border-gray-200 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400">
                  Nenhuma movimentação nova detectada. Todos os {unchangedCount} ativos estão idênticos à sua carteira atual — clique no botão abaixo para atualizar as cotações e saldos.
                </div>
              ) : (
                visibleItems.map((asset) => {
                  const badge = ACTION_BADGE_MAP[asset.action];
                  const cur = asset.currency || 'BRL';

                  return (
                    <div
                      key={asset.tempId}
                      className={`p-3 rounded-xl border transition-all ${
                        asset.selected
                          ? 'bg-white dark:bg-gray-800/80 border-gray-200 dark:border-gray-700 shadow-sm'
                          : 'bg-gray-50/50 dark:bg-gray-900/30 border-gray-200/50 dark:border-gray-800 opacity-75'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={asset.selected}
                          onChange={() =>
                            setDiffItems(prev =>
                              prev.map(a => (a.tempId === asset.tempId ? { ...a, selected: !a.selected } : a))
                            )
                          }
                          className="mt-2 w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />

                        <div className="flex-1 space-y-2">
                          {/* Top metadata row: action badge + type pill + diff summary */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {syncMode === 'sync' && (
                                <Badge color={badge.color}>{badge.label}</Badge>
                              )}
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                                {asset.type}
                              </span>
                              {cur === 'USD' && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300">
                                  USD
                                </span>
                              )}
                            </div>

                            {syncMode === 'sync' && asset.existingId && asset.action !== 'unchanged' && (
                              <span className="text-[11px] text-gray-600 dark:text-gray-300 font-medium">
                                Qtd: <strong>{formatQuantity(asset.existingQuantity || 0)}</strong> →{' '}
                                <strong>{formatQuantity(asset.quantity)}</strong>{' '}
                                <span className={asset.deltaQuantity >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                                  ({asset.deltaQuantity >= 0 ? '+' : ''}{formatQuantity(asset.deltaQuantity)})
                                </span>
                                {' • '}
                                PM: {formatCurrency(asset.existingAveragePrice || 0, cur)} →{' '}
                                {formatCurrency(asset.averagePrice, cur)}
                                {asset.action === 'aporte' && asset.deltaTotalInvested > 0 && (
                                  <>
                                    {' • '}
                                    <span className="text-blue-600 dark:text-blue-400 font-bold">
                                      Aporte: +{formatCurrency(asset.deltaTotalInvested, cur)}
                                    </span>
                                  </>
                                )}
                              </span>
                            )}
                          </div>

                          {/* Editable fields row */}
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                            <div className="sm:col-span-2">
                              <Input
                                placeholder="Ticker"
                                value={asset.ticker}
                                onChange={(e) => handleAssetFieldChange(asset.tempId, 'ticker', e.target.value.toUpperCase())}
                                className="text-xs py-1 font-bold text-blue-600 dark:text-blue-400 font-mono"
                              />
                            </div>

                            <div className="sm:col-span-4">
                              <Input
                                placeholder="Nome / Empresa"
                                value={asset.name}
                                onChange={(e) => handleAssetFieldChange(asset.tempId, 'name', e.target.value)}
                                className="text-xs py-1 font-medium"
                              />
                            </div>

                            <div className="sm:col-span-2">
                              <Input
                                type="text"
                                placeholder="Qtd"
                                value={String(asset.quantity)}
                                onChange={(e) => handleAssetFieldChange(asset.tempId, 'quantity', e.target.value)}
                                className="text-xs py-1 text-center font-mono"
                              />
                            </div>

                            <div className="sm:col-span-2">
                              <Input
                                type="text"
                                placeholder="Preço Médio"
                                value={String(asset.averagePrice)}
                                onChange={(e) => handleAssetFieldChange(asset.tempId, 'averagePrice', e.target.value)}
                                className="text-xs py-1 text-right"
                              />
                            </div>

                            <div className="sm:col-span-1 text-right pr-1">
                              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 block truncate" title={formatCurrency(asset.totalInvested, cur)}>
                                {formatCurrency(asset.totalInvested || asset.quantity * asset.averagePrice, cur)}
                              </span>
                            </div>

                            <div className="sm:col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleDeleteAsset(asset.tempId)}
                                className="text-gray-400 hover:text-red-500 p-1"
                                title="Remover da lista"
                              >
                                <Icon name="delete" size="sm" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Optional removal section for assets missing from CSV */}
            {syncMode === 'sync' && missingAssets.length > 0 && (
              <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/20 space-y-2">
                <div className="flex items-start gap-2">
                  <Icon name="warning" size="sm" className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                      Ativos na carteira ausentes na planilha ({missingAssets.length})
                    </p>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Estes ativos estão na sua carteira atual mas não apareceram na planilha. Estão desmarcados por padrão — marque apenas se vendeu totalmente e quer remover.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[120px] overflow-y-auto pt-1">
                  {missingAssets.map((m) => (
                    <label
                      key={m.investmentId}
                      className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                        m.removeSelected
                          ? 'bg-red-50 dark:bg-red-950/30 border-red-300 dark:border-red-800 text-red-800 dark:text-red-200'
                          : 'bg-white/70 dark:bg-gray-800/60 border-amber-200/70 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={m.removeSelected}
                        onChange={() => handleToggleMissingRemove(m.investmentId)}
                        className="w-3.5 h-3.5 rounded text-red-600 focus:ring-red-500"
                      />
                      <span className="font-bold truncate">{m.ticker || m.name}</span>
                      <span className="text-[11px] text-gray-500 dark:text-gray-400 ml-auto shrink-0">
                        {formatQuantity(m.quantity)} • {formatCurrency(m.currentBalance || m.totalInvested, m.currency)}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex justify-between gap-3 pt-3 border-t border-gray-100 dark:border-gray-800">
              <Button type="button" variant="ghost" onClick={() => setStep('input')}>
                <Icon name="arrow_back" size="sm" /> Voltar
              </Button>

              <div className="flex gap-2">
                <Button type="button" variant="ghost" onClick={handleClose}>
                  Cancelar
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={handleConfirmImport}
                  disabled={
                    isProcessing ||
                    (syncMode === 'append' && selectedItems.length === 0) ||
                    (syncMode === 'sync' && selectedChangesCount === 0 && unchangedItems.length === 0)
                  }
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {isProcessing ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Sincronizando...
                    </>
                  ) : syncMode === 'append' ? (
                    <>
                      <Icon name="check" size="sm" /> Confirmar Importação ({formatCurrency(totalSummaryBrl, 'BRL')})
                    </>
                  ) : selectedChangesCount > 0 ? (
                    <>
                      <Icon name="sync" size="sm" /> Sincronizar Carteira ({selectedChangesCount} {selectedChangesCount === 1 ? 'alteração' : 'alterações'})
                    </>
                  ) : (
                    <>
                      <Icon name="refresh" size="sm" /> Atualizar Cotações/Saldos ({unchangedItems.length} ativos)
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

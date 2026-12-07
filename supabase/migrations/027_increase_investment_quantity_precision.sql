-- Migration 027: Aumentar precisão da quantidade de investimentos para suportar 8 casas decimais (cripto, ETFs fracionários e fundos)
ALTER TABLE public.investments
  ALTER COLUMN quantity TYPE NUMERIC(18, 8);

ALTER TABLE public.investment_entries
  ALTER COLUMN quantity TYPE NUMERIC(18, 8);

// src/model/planos.js — o que cada plano permite. Para mudar um limite, mude só aqui.
export const PLANOS = {
    basico: { nome: 'Básico', maxPratos: 20, permite3d: false },
    completo: { nome: 'Completo', maxPratos: 30, permite3d: true },
};
// Qualquer valor desconhecido (por exemplo, "teste") é tratado como básico
export const chaveDoPlano = (valor) => (PLANOS[valor] ? valor : 'basico');
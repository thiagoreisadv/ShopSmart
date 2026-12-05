/**
 * Dicionário offline de itens de supermercado em português (singular; plurais são gerados automaticamente).
 * Serve para corrigir erros de digitação e reconhecer o que é produto. Não é exaustivo: o que não estiver aqui
 * (e nem no seu histórico) é mantido como digitado e marcado como "não reconhecido".
 */
const RAW = `
água,agua,água de coco,água mineral,água sanitária,água tônica,tônica,gasosa,refrigerante,guaraná,coca-cola,suco,néctar,energético,isotônico,chá,mate,café,capuccino,achocolatado,leite,leite condensado,creme de leite,leite em pó,leite de coco,iogurte,coalhada,manteiga,margarina,requeijão,queijo,mussarela,muçarela,parmesão,provolone,ricota,cream cheese,presunto,peito de peru,salame,mortadela,linguiça,salsicha,bacon,calabresa,ovo,ovos,
arroz,feijão,feijão preto,feijão carioca,lentilha,grão de bico,ervilha,milho,milho de pipoca,pipoca,farinha,farinha de trigo,farinha de mandioca,farofa,fubá,amido de milho,maisena,polvilho,tapioca,aveia,granola,cereal,macarrão,espaguete,parafuso,penne,lasanha,nhoque,miojo,massa,molho de tomate,extrato de tomate,catchup,ketchup,maionese,mostarda,vinagre,azeite,óleo,óleo de soja,sal,açúcar,adoçante,mel,geleia,doce de leite,goiabada,chocolate,bombom,biscoito,bolacha,cookie,torrada,pão,pão de forma,pão francês,pão de queijo,pão de hambúrguer,bolo,fermento,gelatina,pudim,sorvete,
carne,carne moída,carne moida,patinho,acém,alcatra,picanha,contrafilé,filé,costela,fraldinha,maminha,coxão mole,coxão duro,músculo,cupim,bife,frango,peito de frango,coxa,sobrecoxa,asa,peixe,tilápia,salmão,sardinha,atum,camarão,bacalhau,hambúrguer,nuggets,
alface,tomate,cebola,alho,batata,batata doce,cenoura,beterraba,abóbora,abobrinha,berinjela,pepino,pimentão,brócolis,couve,couve-flor,repolho,espinafre,rúcula,agrião,chuchu,vagem,mandioca,inhame,milho verde,cheiro verde,salsinha,cebolinha,coentro,manjericão,hortelã,gengibre,limão,laranja,maçã,banana,uva,pera,melão,melancia,mamão,abacaxi,abacate,morango,manga,goiaba,kiwi,ameixa,pêssego,tangerina,mexerica,maracujá,coco,caqui,figo,
sabão,sabão em pó,sabão em barra,sabonete,detergente,amaciante,desinfetante,cloro,alvejante,limpador,multiuso,esponja,palha de aço,pano de chão,flanela,vassoura,rodo,balde,saco de lixo,papel toalha,papel alumínio,filme plástico,guardanapo,fósforo,vela,inseticida,desodorizador,lustra móveis,
papel higiênico,shampoo,xampu,condicionador,creme dental,pasta de dente,escova de dente,fio dental,enxaguante,desodorante,absorvente,fralda,lenço umedecido,algodão,cotonete,sabonete líquido,hidratante,protetor solar,barbeador,lâmina,
cerveja,vinho,vodka,whisky,cachaça,espumante,gelo,carvão,sacola,pilha,lâmpada,ração,areia de gato,tempero,orégano,pimenta,páprika,colorau,cominho,louro,canela,cravo,noz-moscada,caldo,sazon,azeitona,palmito,milho em conserva,sardinha em lata,atum em lata,
integral,desnatado,semidesnatado,dupla,simples,tripla,folha,natural,light,zero,diet,lactose,orgânico,fresco,congelado,tradicional,extra,grande,pequeno,médio,sachê,pacote,caixa,garrafa,lata,pote,frasco,saco,fatiado,moído,ralado,
frutas,verduras,legumes,hortifruti,limpeza,carnes,bebidas,higiene,padaria,laticínios,frios,mercearia,açougue,congelados,pet
`
export const DICTIONARY: string[] = [...new Set(RAW.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))]

/** Palavras que só ligam termos (não são corrigidas nem contam como "produto reconhecido"). */
export const STOPWORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'ou', 'com', 'sem', 'para', 'pra', 'em', 'no', 'na', 'um', 'uma', 'tipo', 'marca', 'a', 'o', 'as', 'os', 'ao', 'por', 'se', 'que'])

/** Títulos de grupo que são CATEGORIAS (não mercados). Mapeia para o id de categoria do app. */
export const CATEGORY_HEADINGS: Record<string, string> = {
  fruta: 'hortifruti', frutas: 'hortifruti', verdura: 'hortifruti', verduras: 'hortifruti', legume: 'hortifruti', legumes: 'hortifruti', hortifruti: 'hortifruti', feira: 'hortifruti',
  carne: 'acougue', carnes: 'acougue', acougue: 'acougue', frango: 'acougue', peixe: 'acougue',
  padaria: 'padaria', pao: 'padaria', paes: 'padaria',
  laticinios: 'laticinios', frios: 'laticinios', 'laticinios e frios': 'laticinios',
  mercearia: 'mercearia', 'secos': 'mercearia',
  bebida: 'bebidas', bebidas: 'bebidas',
  congelado: 'congelados', congelados: 'congelados',
  limpeza: 'limpeza',
  higiene: 'higiene', 'higiene pessoal': 'higiene', beleza: 'higiene',
  bebe: 'bebes', bebes: 'bebes', pet: 'pet', outros: 'geral',
}

/** Termos de título de lista (viram recado, nunca mercado). */
export const TITLE_WORDS = /\b(lista|compras?|m[eê]s|semana|semanal|mensal|feira|churrasco|natal|ano novo|anivers[aá]rio|festa|pedido|supermercado do)\b/i

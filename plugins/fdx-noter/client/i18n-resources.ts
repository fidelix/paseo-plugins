/*
 * UI text in the nine languages the Paseo app ships. English is the source;
 * Korean is written by hand; the rest are translations open to correction.
 * The text sent to agents is not here: it stays English (shared/format.ts).
 */

type Shape<T> = { readonly [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

/** FDX Noter's own text. Languages other than English and Portuguese reuse English. */
const noterEn = {
  field: {
    placeholder: "Note…",
    placeholderVoice: "Note, or Space to talk…",
    send: "Add note (Enter)",
    copy: "Copy selected text",
  },
  voice: {
    start: "Dictate (Space)",
    stop: "Stop dictation (Space)",
    listening: "Listening… Press Space to stop.",
    transcribing: "Transcribing…",
    nothing: "Didn’t hear anything.",
    failed: "Dictation failed: {{reason}}",
    denied: "Microphone access was denied.",
    unsupported: "This app cannot record audio here.",
  },
  labels: {
    more: "More labels",
    apply: "Apply label (Alt+{{digit}})",
    clear: "Remove label",
  },
  image: {
    attaching: "Attaching image…",
    failed: "Could not attach the image: {{reason}}",
    remove: "Remove image",
    limit: "Up to {{count}} images per note.",
  },
  rows: {
    title: "Notes ({{count}})",
    edit: "Edit note",
    collapse: "Collapse notes",
    expand: "Show notes",
    noComment: "No comment",
  },
  pill: {
    label: "Notes ({{count}})",
  },
  /** Sent as the message text when it holds only notes. */
  send: {
    one: "See my note.",
    many: "See my {{count}} notes.",
  },
  settings: {
    title: "FDX Noter",
    behavior: "When you select text",
    openOnSelect: "Open the note field right away",
    openOnSelectHint: "Off shows a small bar first; typing or Space still starts a note.",
    focusComposer: "Also focus the message box when adding a note without Enter",
    autoSave: "Auto-save",
    autoSaveHint: "Save a note when dictation ends, or when you click away from a note you started.",
    voice: "Dictation",
    voiceHint: "Uses the OpenAI speech settings of Paseo dictation on this host.",
    voiceSilence: "Stop after silence",
    voiceSilenceHint: "After you speak, a pause this long ends recording. Press Space to stop sooner.",
    voiceOff: "Off",
    voiceButton: "Mic button and Space",
    voiceAuto: "Start listening when the field opens",
    display: "Message box",
    composerRows: "List notes inside the message box (desktop and web)",
    composerRowsHint: "Off keeps Paseo's attachment chips. The Notes pill works either way.",
    labels: "Quick labels",
    labelsHint: "The first two are the thumbs in the note field. Alt+1…Alt+0 apply them in order. An instruction goes to the agent with every note that uses the label.",
    labelsEmoji: "Emoji",
    labelsName: "Label name",
    labelsTip: "Instruction for the agent (optional)",
    labelsTipToggle: "Instruction for the agent",
    labelsUp: "Move up",
    labelsDown: "Move down",
    labelsRemove: "Remove label",
    labelsAdd: "Add label",
    labelsFull: "Up to {{count}} labels",
    labelsReset: "Restore defaults",
    labelsResetConfirm: "Replace with the defaults?",
    labelsInvalid: "Every label needs an emoji and a name.",
    saving: "Saving…",
    saved: "Saved",
  },
} as const;

const noterPtBR: Shape<typeof noterEn> = {
  field: {
    placeholder: "Nota…",
    placeholderVoice: "Nota, ou Espaço para falar…",
    send: "Adicionar nota (Enter)",
    copy: "Copiar o texto selecionado",
  },
  voice: {
    start: "Ditar (Espaço)",
    stop: "Parar de ditar (Espaço)",
    listening: "Ouvindo… Pressione Espaço para parar.",
    transcribing: "Transcrevendo…",
    nothing: "Não ouvi nada.",
    failed: "O ditado falhou: {{reason}}",
    denied: "O acesso ao microfone foi negado.",
    unsupported: "Este app não consegue gravar áudio aqui.",
  },
  labels: {
    more: "Mais rótulos",
    apply: "Aplicar rótulo (Alt+{{digit}})",
    clear: "Remover rótulo",
  },
  image: {
    attaching: "Anexando imagem…",
    failed: "Não foi possível anexar a imagem: {{reason}}",
    remove: "Remover imagem",
    limit: "Até {{count}} imagens por nota.",
  },
  rows: {
    title: "Notas ({{count}})",
    edit: "Editar nota",
    collapse: "Recolher notas",
    expand: "Mostrar notas",
    noComment: "Sem comentário",
  },
  pill: {
    label: "Notas ({{count}})",
  },
  /** Sent as the message text when it holds only notes. */
  send: {
    one: "Veja minha nota.",
    many: "Veja minhas {{count}} notas.",
  },
  settings: {
    title: "FDX Noter",
    behavior: "Ao selecionar texto",
    openOnSelect: "Abrir o campo de nota na hora",
    openOnSelectHint: "Desligado mostra uma barra pequena antes; digitar ou Espaço ainda começa uma nota.",
    focusComposer: "Focar o prompt também ao adicionar uma nota sem usar Enter",
    autoSave: "Salvar automaticamente",
    autoSaveHint: "Salva a nota quando o ditado termina, ou quando você clica fora de uma nota começada.",
    voice: "Ditado",
    voiceHint: "Usa as configurações de fala OpenAI do ditado do Paseo neste host.",
    voiceSilence: "Parar após silêncio",
    voiceSilenceHint: "Depois que você começar a falar, uma pausa dessa duração encerra a gravação. Pressione Espaço para parar antes.",
    voiceOff: "Desligado",
    voiceButton: "Botão de microfone e Espaço",
    voiceAuto: "Começar a ouvir quando o campo abrir",
    display: "Caixa de mensagem",
    composerRows: "Listar as notas dentro da caixa de mensagem (desktop e web)",
    composerRowsHint: "Desligado mantém os chips de anexo do Paseo. A pílula Notas funciona nos dois casos.",
    labels: "Rótulos rápidos",
    labelsHint: "Os dois primeiros são os polegares do campo de nota. Alt+1…Alt+0 aplicam os rótulos na ordem. A instrução vai para o agente com toda nota que usa o rótulo.",
    labelsEmoji: "Emoji",
    labelsName: "Nome do rótulo",
    labelsTip: "Instrução para o agente (opcional)",
    labelsTipToggle: "Instrução para o agente",
    labelsUp: "Subir",
    labelsDown: "Descer",
    labelsRemove: "Remover rótulo",
    labelsAdd: "Adicionar rótulo",
    labelsFull: "Até {{count}} rótulos",
    labelsReset: "Restaurar padrão",
    labelsResetConfirm: "Trocar pelos padrões?",
    labelsInvalid: "Todo rótulo precisa de um emoji e um nome.",
    saving: "Salvando…",
    saved: "Salvo",
  },
};

const en = {
  noter: noterEn,
  list: { close: "Close", cancel: "Cancel", jump: "Jump to passage" },
  quote: { comment: "Comment on selected text", quick: "Quote selected text without a comment" },
  source: {
    title: "Note",
    pickerTitle: "Attach a passage from earlier replies",
    searchPlaceholder: "Search earlier replies",
  },
  bar: {
    label: "Selection",
    add: "Add to chat",
    copy: "Copy",
    copied: "Copied",
  },
  badge: {
    edit: "Edit comment",
  },
  card: {
    placeholder: "Add an optional comment…",
    submit: "Add",
    save: "Save",
    delete: "Delete note",
  },
  toast: {
    deleted: "Note {{number}} deleted",
    deletedItem: "Note deleted",
    undo: "Undo",
  },
  errors: {
    noComposer: "The message box of this chat is not available.",
    annotationGone: "This note is no longer in the message box.",
  },
} as const;

type Base = Shape<Omit<typeof en, "noter">>;

const ko: Base = {
  list: { close: "닫기", cancel: "취소", jump: "원문 이동" },
  quote: { comment: "선택한 텍스트에 코멘트 달기", quick: "선택한 텍스트를 코멘트 없이 인용" },
  source: {
    title: "인용",
    pickerTitle: "이전 답변에서 문단 첨부",
    searchPlaceholder: "이전 답변 검색",
  },
  bar: {
    label: "선택한 텍스트",
    add: "채팅에 추가",
    copy: "복사",
    copied: "복사됨",
  },
  badge: {
    edit: "코멘트 수정",
  },
  card: {
    placeholder: "코멘트 추가 (선택)…",
    submit: "추가",
    save: "저장",
    delete: "인용 삭제",
  },
  toast: {
    deleted: "인용 {{number}}번을 지웠습니다",
    deletedItem: "인용을 지웠습니다",
    undo: "되돌리기",
  },
  errors: {
    noComposer: "이 채팅의 입력창을 찾지 못했습니다.",
    annotationGone: "이 인용이 입력창에서 사라졌습니다.",
  },
};

const ja: Base = {
  list: { close: "閉じる", cancel: "キャンセル", jump: "引用元へ移動" },
  quote: { comment: "選択したテキストにコメントする", quick: "選択したテキストをコメントなしで引用" },
  source: {
    title: "注釈",
    pickerTitle: "以前の返信から段落を添付",
    searchPlaceholder: "以前の返信を検索",
  },
  bar: {
    label: "選択範囲",
    add: "チャットに追加",
    copy: "コピー",
    copied: "コピーしました",
  },
  badge: {
    edit: "コメントを編集",
  },
  card: {
    placeholder: "コメントを追加（任意）…",
    submit: "追加",
    save: "保存",
    delete: "注釈を削除",
  },
  toast: {
    deleted: "注釈 {{number}} を削除しました",
    deletedItem: "注釈を削除しました",
    undo: "元に戻す",
  },
  errors: {
    noComposer: "このチャットの入力欄が見つかりません。",
    annotationGone: "この注釈は入力欄から削除されました。",
  },
};

const zhCN: Base = {
  list: { close: "关闭", cancel: "取消", jump: "跳转到原文" },
  quote: { comment: "为所选文本添加评论", quick: "直接引用所选文本" },
  source: {
    title: "批注",
    pickerTitle: "从之前的回复中附加段落",
    searchPlaceholder: "搜索之前的回复",
  },
  bar: {
    label: "所选文字",
    add: "添加到聊天",
    copy: "复制",
    copied: "已复制",
  },
  badge: {
    edit: "编辑评论",
  },
  card: {
    placeholder: "添加评论（可选）…",
    submit: "添加",
    save: "保存",
    delete: "删除批注",
  },
  toast: {
    deleted: "已删除批注 {{number}}",
    deletedItem: "已删除批注",
    undo: "撤销",
  },
  errors: {
    noComposer: "找不到此聊天的输入框。",
    annotationGone: "此批注已不在输入框中。",
  },
};

const es: Base = {
  list: { close: "Cerrar", cancel: "Cancelar", jump: "Ir al fragmento" },
  quote: { comment: "Comentar el texto seleccionado", quick: "Citar el texto seleccionado sin comentario" },
  source: {
    title: "Anotación",
    pickerTitle: "Adjuntar un pasaje de respuestas anteriores",
    searchPlaceholder: "Buscar en respuestas anteriores",
  },
  bar: {
    label: "Selección",
    add: "Añadir al chat",
    copy: "Copiar",
    copied: "Copiado",
  },
  badge: {
    edit: "Editar comentario",
  },
  card: {
    placeholder: "Añade un comentario opcional…",
    submit: "Añadir",
    save: "Guardar",
    delete: "Eliminar anotación",
  },
  toast: {
    deleted: "Anotación {{number}} eliminada",
    deletedItem: "Anotación eliminada",
    undo: "Deshacer",
  },
  errors: {
    noComposer: "El cuadro de mensaje de este chat no está disponible.",
    annotationGone: "Esta anotación ya no está en el cuadro de mensaje.",
  },
};

const fr: Base = {
  list: { close: "Fermer", cancel: "Annuler", jump: "Voir le passage" },
  quote: { comment: "Commenter le texte sélectionné", quick: "Citer le texte sélectionné sans commentaire" },
  source: {
    title: "Note",
    pickerTitle: "Joindre un passage des réponses précédentes",
    searchPlaceholder: "Rechercher dans les réponses précédentes",
  },
  bar: {
    label: "Sélection",
    add: "Ajouter au chat",
    copy: "Copier",
    copied: "Copié",
  },
  badge: {
    edit: "Modifier le commentaire",
  },
  card: {
    placeholder: "Ajouter un commentaire facultatif…",
    submit: "Ajouter",
    save: "Enregistrer",
    delete: "Supprimer l’annotation",
  },
  toast: {
    deleted: "Annotation {{number}} supprimée",
    deletedItem: "Annotation supprimée",
    undo: "Annuler",
  },
  errors: {
    noComposer: "La zone de message de ce chat n’est pas disponible.",
    annotationGone: "Cette annotation n’est plus dans la zone de message.",
  },
};

const ptBR: Base = {
  list: { close: "Fechar", cancel: "Cancelar", jump: "Ir para o trecho" },
  quote: { comment: "Comentar o texto selecionado", quick: "Citar o texto selecionado sem comentário" },
  source: {
    title: "Nota",
    pickerTitle: "Anexar um trecho de respostas anteriores",
    searchPlaceholder: "Pesquisar respostas anteriores",
  },
  bar: {
    label: "Seleção",
    add: "Adicionar ao chat",
    copy: "Copiar",
    copied: "Copiado",
  },
  badge: {
    edit: "Editar comentário",
  },
  card: {
    placeholder: "Adicione um comentário opcional…",
    submit: "Adicionar",
    save: "Salvar",
    delete: "Excluir nota",
  },
  toast: {
    deleted: "Nota {{number}} excluída",
    deletedItem: "Nota excluída",
    undo: "Desfazer",
  },
  errors: {
    noComposer: "A caixa de mensagem deste chat não está disponível.",
    annotationGone: "Esta nota não está mais na caixa de mensagem.",
  },
};

const ru: Base = {
  list: { close: "Закрыть", cancel: "Отмена", jump: "Перейти к отрывку" },
  quote: { comment: "Комментировать выделенный текст", quick: "Цитировать выделенный текст без комментария" },
  source: {
    title: "Аннотация",
    pickerTitle: "Прикрепить фрагмент из прошлых ответов",
    searchPlaceholder: "Поиск в прошлых ответах",
  },
  bar: {
    label: "Выделение",
    add: "Добавить в чат",
    copy: "Копировать",
    copied: "Скопировано",
  },
  badge: {
    edit: "Изменить комментарий",
  },
  card: {
    placeholder: "Добавьте комментарий (необязательно)…",
    submit: "Добавить",
    save: "Сохранить",
    delete: "Удалить аннотацию",
  },
  toast: {
    deleted: "Аннотация {{number}} удалена",
    deletedItem: "Аннотация удалена",
    undo: "Отменить",
  },
  errors: {
    noComposer: "Поле ввода этого чата недоступно.",
    annotationGone: "Эта аннотация больше не находится в поле ввода.",
  },
};

const ar: Base = {
  list: { close: "إغلاق", cancel: "إلغاء", jump: "الانتقال إلى النص الأصلي" },
  quote: { comment: "التعليق على النص المحدد", quick: "اقتباس النص المحدد دون تعليق" },
  source: {
    title: "تعليق توضيحي",
    pickerTitle: "إرفاق مقطع من الردود السابقة",
    searchPlaceholder: "البحث في الردود السابقة",
  },
  bar: {
    label: "التحديد",
    add: "إضافة إلى الدردشة",
    copy: "نسخ",
    copied: "تم النسخ",
  },
  badge: {
    edit: "تعديل التعليق",
  },
  card: {
    placeholder: "أضف تعليقًا اختياريًا…",
    submit: "إضافة",
    save: "حفظ",
    delete: "حذف التعليق التوضيحي",
  },
  toast: {
    deleted: "تم حذف التعليق التوضيحي {{number}}",
    deletedItem: "تم حذف التعليق التوضيحي",
    undo: "تراجع",
  },
  errors: {
    noComposer: "مربع الرسائل لهذه الدردشة غير متاح.",
    annotationGone: "لم يعد هذا التعليق التوضيحي موجودًا في مربع الرسائل.",
  },
};

export const resources = {
  en,
  ko: { ...ko, noter: noterEn },
  ja: { ...ja, noter: noterEn },
  "zh-CN": { ...zhCN, noter: noterEn },
  es: { ...es, noter: noterEn },
  fr: { ...fr, noter: noterEn },
  "pt-BR": { ...ptBR, noter: noterPtBR },
  ru: { ...ru, noter: noterEn },
  ar: { ...ar, noter: noterEn },
};

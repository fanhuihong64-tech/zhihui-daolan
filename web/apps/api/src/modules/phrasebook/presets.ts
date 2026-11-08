/**
 * 平台预置的景区常用问答（多语言与语音 §6.4）：中、英、日、韩。项目在后台「导入预置短语」时复制进去，之后各改各的。
 *
 * 写法约定（不编造景区业务数据）：
 * - 游客一侧是问题或求助（「洗手间在哪里？」「我的孩子走失了」），工作人员一侧是通用应答（「请稍等」「请看屏幕上的地图」）；
 * - 不写任何具体位置、时间、价格、电话、服务项目——这些因景区而异，需要的项目自己加短语；
 * - 开放时间这类只写「请以现场公告为准」这种中性说法。
 * 预置键 = 意图键；项目里改过文字后再次导入也不会覆盖（按预置键跳过已导入的短语）。
 */

export const PRESET_LANGS = ['zh-Hans', 'en', 'ja', 'ko'] as const
type PresetLang = (typeof PRESET_LANGS)[number]
type Texts = Record<PresetLang, string>

export interface PresetCategory {
  key: string
  names: Texts
  phrases: { intent: string; texts: Texts }[]
}

export const PHRASE_PRESETS: readonly PresetCategory[] = [
  {
    key: 'facilities',
    names: { 'zh-Hans': '设施', en: 'Facilities', ja: '施設', ko: '시설' },
    phrases: [
      {
        intent: 'toilet',
        texts: {
          'zh-Hans': '请问洗手间在哪里？',
          en: 'Where is the restroom?',
          ja: 'トイレはどこですか？',
          ko: '화장실이 어디에 있나요?',
        },
      },
      {
        intent: 'charging',
        texts: {
          'zh-Hans': '哪里可以给手机充电？',
          en: 'Where can I charge my phone?',
          ja: 'スマートフォンはどこで充電できますか？',
          ko: '휴대폰은 어디에서 충전할 수 있나요?',
        },
      },
      {
        intent: 'storage',
        texts: {
          'zh-Hans': '哪里可以寄存行李？',
          en: 'Where can I store my luggage?',
          ja: '荷物はどこで預けられますか？',
          ko: '짐은 어디에 맡길 수 있나요?',
        },
      },
      {
        intent: 'drinking_water',
        texts: {
          'zh-Hans': '哪里有饮用水？',
          en: 'Where can I get drinking water?',
          ja: '飲み水はどこにありますか？',
          ko: '마실 물은 어디에 있나요?',
        },
      },
      {
        intent: 'visitor_center',
        texts: {
          'zh-Hans': '游客服务中心在哪里？',
          en: 'Where is the visitor center?',
          ja: 'ビジターセンターはどこですか？',
          ko: '관광안내소는 어디에 있나요?',
        },
      },
    ],
  },
  {
    key: 'directions',
    names: {
      'zh-Hans': '出入与方向',
      en: 'Directions',
      ja: '出入口と道案内',
      ko: '출입구와 길 안내',
    },
    phrases: [
      {
        intent: 'exit',
        texts: {
          'zh-Hans': '请问出口在哪里？',
          en: 'Where is the exit?',
          ja: '出口はどこですか？',
          ko: '출구가 어디에 있나요?',
        },
      },
      {
        intent: 'ticket_office',
        texts: {
          'zh-Hans': '售票处在哪里？',
          en: 'Where is the ticket office?',
          ja: 'チケット売り場はどこですか？',
          ko: '매표소가 어디에 있나요?',
        },
      },
      {
        intent: 'how_to_get_there',
        texts: {
          'zh-Hans': '请问怎么去这里？',
          en: 'How do I get here?',
          ja: 'ここへはどうやって行けばいいですか？',
          ko: '여기에 어떻게 가나요?',
        },
      },
      {
        intent: 'see_map',
        texts: {
          'zh-Hans': '请看屏幕上的地图，按路线前往。',
          en: 'Please check the map on the screen and follow the route.',
          ja: '画面の地図をご覧になり、ルートに沿ってお進みください。',
          ko: '화면의 지도를 보시고 경로를 따라 이동해 주세요.',
        },
      },
    ],
  },
  {
    key: 'tickets_hours',
    names: {
      'zh-Hans': '票务与开放时间',
      en: 'Tickets and hours',
      ja: 'チケットと開館時間',
      ko: '티켓과 운영 시간',
    },
    phrases: [
      {
        intent: 'buy_ticket',
        texts: {
          'zh-Hans': '在哪里买票？',
          en: 'Where can I buy a ticket?',
          ja: 'チケットはどこで買えますか？',
          ko: '표는 어디에서 살 수 있나요?',
        },
      },
      {
        intent: 'opening_hours',
        texts: {
          'zh-Hans': '请问开放时间是几点到几点？',
          en: 'What are the opening hours?',
          ja: '開館時間は何時から何時までですか？',
          ko: '운영 시간은 몇 시부터 몇 시까지인가요?',
        },
      },
      {
        intent: 'closing_time',
        texts: {
          'zh-Hans': '今天几点闭园？',
          en: 'What time do you close today?',
          ja: '今日は何時に閉まりますか？',
          ko: '오늘은 몇 시에 문을 닫나요?',
        },
      },
      {
        intent: 'hours_notice',
        texts: {
          'zh-Hans': '开放时间请以现场公告为准。',
          en: 'Please refer to the posted notice for the opening hours.',
          ja: '開館時間は現地の掲示をご確認ください。',
          ko: '운영 시간은 현장 공지를 확인해 주세요.',
        },
      },
    ],
  },
  {
    key: 'safety',
    names: {
      'zh-Hans': '急救与安全',
      en: 'First aid and safety',
      ja: '救護と安全',
      ko: '응급과 안전',
    },
    phrases: [
      {
        intent: 'first_aid',
        texts: {
          'zh-Hans': '我需要急救帮助。',
          en: 'I need first aid.',
          ja: '救護が必要です。',
          ko: '응급 처치가 필요해요.',
        },
      },
      {
        intent: 'someone_injured',
        texts: {
          'zh-Hans': '这里有人受伤了。',
          en: 'Someone is injured here.',
          ja: 'ここにけが人がいます。',
          ko: '여기 다친 사람이 있어요.',
        },
      },
      {
        intent: 'call_staff',
        texts: {
          'zh-Hans': '请帮我联系工作人员。',
          en: 'Please contact a staff member for me.',
          ja: 'スタッフを呼んでください。',
          ko: '직원을 불러 주세요.',
        },
      },
      {
        intent: 'staff_coming',
        texts: {
          'zh-Hans': '请在原地稍等，工作人员马上过来。',
          en: 'Please wait here. A staff member will be with you shortly.',
          ja: 'その場で少々お待ちください。すぐにスタッフが参ります。',
          ko: '그 자리에서 잠시만 기다려 주세요. 곧 직원이 갑니다.',
        },
      },
    ],
  },
  {
    key: 'lost_found',
    names: {
      'zh-Hans': '走失与寻物',
      en: 'Lost and found',
      ja: '迷子と落とし物',
      ko: '미아와 분실물',
    },
    phrases: [
      {
        intent: 'lost_child',
        texts: {
          'zh-Hans': '我的孩子走失了。',
          en: 'My child is missing.',
          ja: '子どもが迷子になりました。',
          ko: '아이를 잃어버렸어요.',
        },
      },
      {
        intent: 'lost_companion',
        texts: {
          'zh-Hans': '我和同伴走散了。',
          en: 'I got separated from my companions.',
          ja: '連れとはぐれてしまいました。',
          ko: '일행과 떨어졌어요.',
        },
      },
      {
        intent: 'lost_item',
        texts: {
          'zh-Hans': '我的东西丢了。',
          en: 'I have lost something.',
          ja: '落とし物をしました。',
          ko: '물건을 잃어버렸어요.',
        },
      },
      {
        intent: 'describe_person',
        texts: {
          'zh-Hans': '请告诉我们走失者的年龄和衣着。',
          en: 'Please tell us the age and clothing of the missing person.',
          ja: '迷子になった方の年齢と服装を教えてください。',
          ko: '잃어버린 분의 나이와 옷차림을 알려 주세요.',
        },
      },
    ],
  },
  {
    key: 'accessibility',
    names: { 'zh-Hans': '无障碍', en: 'Accessibility', ja: 'バリアフリー', ko: '무장애 시설' },
    phrases: [
      {
        intent: 'accessible_path',
        texts: {
          'zh-Hans': '无障碍通道在哪里？',
          en: 'Where is the accessible route?',
          ja: 'バリアフリーの通路はどこですか？',
          ko: '무장애 통로는 어디에 있나요?',
        },
      },
      {
        intent: 'wheelchair_ok',
        texts: {
          'zh-Hans': '这条路轮椅可以通过吗？',
          en: 'Is this route wheelchair accessible?',
          ja: 'この道は車いすで通れますか？',
          ko: '이 길은 휠체어로 지나갈 수 있나요?',
        },
      },
      {
        intent: 'need_assistance',
        texts: {
          'zh-Hans': '我行动不便，需要协助。',
          en: 'I have limited mobility and need assistance.',
          ja: '体が不自由なので、手助けが必要です。',
          ko: '거동이 불편해서 도움이 필요해요.',
        },
      },
    ],
  },
  {
    key: 'general',
    names: {
      'zh-Hans': '常用应答',
      en: 'Common replies',
      ja: 'よく使う応答',
      ko: '자주 쓰는 대답',
    },
    phrases: [
      {
        intent: 'please_wait',
        texts: {
          'zh-Hans': '请稍等。',
          en: 'One moment, please.',
          ja: '少々お待ちください。',
          ko: '잠시만 기다려 주세요.',
        },
      },
      {
        intent: 'thank_you',
        texts: {
          'zh-Hans': '谢谢。',
          en: 'Thank you.',
          ja: 'ありがとうございます。',
          ko: '감사합니다.',
        },
      },
      {
        intent: 'sorry',
        texts: {
          'zh-Hans': '对不起。',
          en: 'I am sorry.',
          ja: '申し訳ありません。',
          ko: '죄송합니다.',
        },
      },
      {
        intent: 'say_again',
        texts: {
          'zh-Hans': '请再说一遍。',
          en: 'Could you say that again, please?',
          ja: 'もう一度言っていただけますか？',
          ko: '다시 한번 말씀해 주시겠어요?',
        },
      },
      {
        intent: 'use_screen',
        texts: {
          'zh-Hans': '抱歉，我听不懂。请在屏幕上选择短语。',
          en: 'Sorry, I do not understand. Please choose a phrase on the screen.',
          ja: 'すみません、分かりません。画面でフレーズを選んでください。',
          ko: '죄송하지만 이해하지 못했어요. 화면에서 문구를 골라 주세요.',
        },
      },
      {
        intent: 'no_problem',
        texts: {
          'zh-Hans': '好的，没问题。',
          en: 'Sure, no problem.',
          ja: 'はい、かしこまりました。',
          ko: '네, 알겠습니다.',
        },
      },
    ],
  },
]

/** 预置短语总数（导入时算「还能导入多少条」） */
export const PRESET_PHRASE_COUNT = PHRASE_PRESETS.reduce((n, c) => n + c.phrases.length, 0)

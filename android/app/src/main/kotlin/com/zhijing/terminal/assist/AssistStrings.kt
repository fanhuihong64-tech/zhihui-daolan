package com.zhijing.terminal.assist

import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistTier

/**
 * 求助界面文字（中 / 英 / 日 / 韩），与导览界面一样按游客选的语种即时切换，缺的语种回退到简体中文。
 * 「已通知管理员，请在原地稍候」与内容包短语库 staff_coming 的意思一致，那条有音频时同时播报。
 */
class AssistStrings(
    val button: String,
    val chooseTitle: String,
    val reasons: Map<AssistReason, String>,
    val confirm: String,
    val cancel: String,
    val notified: String,
    val sending: String,
    val queued: String,
    val tierLine: Map<AssistTier, String>,
    val handling: String,
    val onsite: String,
    val resolved: String,
    val phonesTitle: String,
    val emergencyLabel: String,
    val rescueLabel: String,
    val routeTitle: String,
    val routeGo: String,
    val repliesTitle: String,
    val close: String,
) {
    companion object {
        val ZH = AssistStrings(
            button = "求助",
            chooseTitle = "请选择需要什么帮助",
            reasons = mapOf(
                AssistReason.UNWELL to "身体不适",
                AssistReason.DIRECTIONS to "问路",
                AssistReason.LOST to "走失",
                AssistReason.OTHER to "其他",
            ),
            confirm = "发出求助",
            cancel = "取消",
            notified = "已通知管理员，请在原地稍候",
            sending = "正在通知管理员，请在原地稍候",
            queued = "网络暂时中断，求助已保存，联网后自动发出。请在原地稍候",
            tierLine = mapOf(
                AssistTier.VIDEO to "管理员可能会与您视频通话",
                AssistTier.VOICE to "管理员可能会与您语音通话",
                AssistTier.TEXT to "管理员的回复会显示在这里",
                AssistTier.ALARM to "情况紧急请直接拨打下方电话",
            ),
            handling = "管理员正在处理",
            onsite = "工作人员正在赶来",
            resolved = "管理员已处理完毕",
            phonesTitle = "紧急电话",
            emergencyLabel = "急救",
            rescueLabel = "景区救援",
            routeTitle = "最近的服务点",
            routeGo = "带我去",
            repliesTitle = "管理员回复",
            close = "返回导览",
        )

        val EN = AssistStrings(
            button = "Help",
            chooseTitle = "What do you need help with?",
            reasons = mapOf(
                AssistReason.UNWELL to "Feeling unwell",
                AssistReason.DIRECTIONS to "Directions",
                AssistReason.LOST to "Lost or separated",
                AssistReason.OTHER to "Something else",
            ),
            confirm = "Send for help",
            cancel = "Cancel",
            notified = "Staff have been notified. Please wait here.",
            sending = "Notifying staff. Please wait here.",
            queued = "No network right now. Your request is saved and will be sent automatically. Please wait here.",
            tierLine = mapOf(
                AssistTier.VIDEO to "Staff may start a video call with you",
                AssistTier.VOICE to "Staff may start a voice call with you",
                AssistTier.TEXT to "Replies from staff will appear here",
                AssistTier.ALARM to "In an emergency, call the number below",
            ),
            handling = "Staff are on it",
            onsite = "A staff member is on the way",
            resolved = "Staff have handled your request",
            phonesTitle = "Emergency numbers",
            emergencyLabel = "Ambulance",
            rescueLabel = "Site rescue",
            routeTitle = "Nearest service point",
            routeGo = "Take me there",
            repliesTitle = "Message from staff",
            close = "Back to guide",
        )

        val JA = AssistStrings(
            button = "ヘルプ",
            chooseTitle = "どのような助けが必要ですか",
            reasons = mapOf(
                AssistReason.UNWELL to "体調が悪い",
                AssistReason.DIRECTIONS to "道を尋ねる",
                AssistReason.LOST to "迷子・はぐれた",
                AssistReason.OTHER to "その他",
            ),
            confirm = "助けを呼ぶ",
            cancel = "キャンセル",
            notified = "管理者に通知しました。その場でお待ちください。",
            sending = "管理者に通知しています。その場でお待ちください。",
            queued = "ネットワークが切れています。依頼は保存され、接続後に自動で送信されます。その場でお待ちください。",
            tierLine = mapOf(
                AssistTier.VIDEO to "管理者からビデオ通話が入ることがあります",
                AssistTier.VOICE to "管理者から音声通話が入ることがあります",
                AssistTier.TEXT to "管理者からの返信はここに表示されます",
                AssistTier.ALARM to "緊急の場合は下の番号に電話してください",
            ),
            handling = "対応中です",
            onsite = "スタッフが向かっています",
            resolved = "対応が完了しました",
            phonesTitle = "緊急連絡先",
            emergencyLabel = "救急",
            rescueLabel = "園内救護",
            routeTitle = "最寄りのサービス窓口",
            routeGo = "案内する",
            repliesTitle = "管理者からの返信",
            close = "ガイドに戻る",
        )

        val KO = AssistStrings(
            button = "도움 요청",
            chooseTitle = "어떤 도움이 필요하세요?",
            reasons = mapOf(
                AssistReason.UNWELL to "몸이 안 좋아요",
                AssistReason.DIRECTIONS to "길 찾기",
                AssistReason.LOST to "일행을 잃었어요",
                AssistReason.OTHER to "기타",
            ),
            confirm = "도움 요청 보내기",
            cancel = "취소",
            notified = "관리자에게 알렸습니다. 그 자리에서 기다려 주세요.",
            sending = "관리자에게 알리는 중입니다. 그 자리에서 기다려 주세요.",
            queued = "지금 네트워크가 끊겼습니다. 요청이 저장되어 연결되면 자동으로 전송됩니다. 그 자리에서 기다려 주세요.",
            tierLine = mapOf(
                AssistTier.VIDEO to "관리자가 영상 통화를 걸 수 있습니다",
                AssistTier.VOICE to "관리자가 음성 통화를 걸 수 있습니다",
                AssistTier.TEXT to "관리자의 답장이 여기에 표시됩니다",
                AssistTier.ALARM to "긴급하면 아래 번호로 전화하세요",
            ),
            handling = "처리 중입니다",
            onsite = "직원이 가고 있습니다",
            resolved = "처리가 완료되었습니다",
            phonesTitle = "긴급 전화",
            emergencyLabel = "구급",
            rescueLabel = "현장 구조",
            routeTitle = "가장 가까운 서비스 센터",
            routeGo = "길 안내",
            repliesTitle = "관리자 답장",
            close = "안내로 돌아가기",
        )

        val ALL = listOf(ZH, EN, JA, KO)

        fun of(lang: String): AssistStrings = when (lang.substringBefore('-')) {
            "en" -> EN
            "ja" -> JA
            "ko" -> KO
            else -> ZH
        }
    }
}

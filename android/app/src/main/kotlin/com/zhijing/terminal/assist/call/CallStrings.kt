package com.zhijing.terminal.assist.call

import com.zhijing.core.assist.call.CallEndReason
import com.zhijing.core.assist.call.CallPhase

/** 通话标识与小窗的文字（中 / 英 / 日 / 韩），跟求助界面一样按游客选的语种，缺的回退简体中文 */
class CallStrings(
    val ringing: String,
    val connecting: String,
    val inCall: String,
    val voiceOnly: String,
    val ended: String,
    val failed: String,
    val hangup: String,
    val adminVideo: String,
) {
    fun status(phase: CallPhase, reason: CallEndReason?): String = when (phase) {
        CallPhase.RINGING -> ringing
        CallPhase.OFFERED, CallPhase.ANSWERED -> connecting
        CallPhase.ACTIVE -> inCall
        CallPhase.ENDED -> if (reason == CallEndReason.REMOTE || reason == CallEndReason.LOCAL || reason == CallEndReason.CLOSED) ended else failed
        CallPhase.IDLE -> ""
    }

    companion object {
        val ZH = CallStrings(
            ringing = "管理员正在接通",
            connecting = "通话中 · 正在连接",
            inCall = "通话中",
            voiceOnly = "网络较慢，已改为语音",
            ended = "通话已结束",
            failed = "通话没能接通，请在原地稍候",
            hangup = "挂断",
            adminVideo = "管理员画面",
        )
        val EN = CallStrings(
            ringing = "Staff are calling",
            connecting = "On call · connecting",
            inCall = "On call",
            voiceOnly = "Slow network, switched to voice",
            ended = "Call ended",
            failed = "The call could not connect. Please wait here.",
            hangup = "Hang up",
            adminVideo = "Staff video",
        )
        val JA = CallStrings(
            ringing = "スタッフが呼び出し中です",
            connecting = "通話中・接続しています",
            inCall = "通話中",
            voiceOnly = "回線が遅いため音声に切り替えました",
            ended = "通話が終了しました",
            failed = "通話がつながりませんでした。その場でお待ちください。",
            hangup = "切る",
            adminVideo = "スタッフの映像",
        )
        val KO = CallStrings(
            ringing = "관리자가 연결 중입니다",
            connecting = "통화 중 · 연결 중",
            inCall = "통화 중",
            voiceOnly = "네트워크가 느려 음성으로 바꿨습니다",
            ended = "통화가 끝났습니다",
            failed = "통화가 연결되지 않았습니다. 그 자리에서 기다려 주세요.",
            hangup = "끊기",
            adminVideo = "관리자 화면",
        )

        val ALL = listOf(ZH, EN, JA, KO)

        fun of(lang: String): CallStrings = when (lang.substringBefore('-')) {
            "en" -> EN
            "ja" -> JA
            "ko" -> KO
            else -> ZH
        }
    }
}

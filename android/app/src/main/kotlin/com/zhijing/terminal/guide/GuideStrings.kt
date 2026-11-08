package com.zhijing.terminal.guide

/**
 * 导览界面文字（中 / 英 / 日 / 韩）。导览界面随游客选的语种即时切换，所以不用 Android 资源限定符，
 * 而是按会话语种取；缺的语种回退到简体中文。设备码、维护等安装工界面仍用 strings.xml。
 */
class GuideStrings(
    val guide: String,
    val searchHint: String,
    val nearby: String,
    val nearbyNote: String,
    val categories: String,
    val youAreHere: String,
    val north: String,
    val goHere: String,
    val goHereLater: String,
    val openHours: String,
    val openHoursMissing: String,
    val home: String,
    val back: String,
    val noResults: String,
    val results: String,
    val clear: String,
    val done: String,
    val touchToStart: String,
    val returning: String,
    val missingLang: (String) -> String,
    val position: (String) -> String,
    val directions: List<String>,
    val meters: (Int) -> String,
    val zoomIn: String,
    val zoomOut: String,
    val locate: String,
    val searchTitle: String,
    val all: String,
    /** 讲解音频（内容包 v1.1） */
    val narration: String,
    val play: String,
    val pause: String,
    val speed: String,
    /** (缺的语种名, 正在放的语种名) → 「暂无韩文讲解，播放英文」 */
    val narrationFallback: (String, String) -> String,
) {
    companion object {
        private val ZH = GuideStrings(
            guide = "导览",
            searchHint = "搜索地点 · 拼音或首字母",
            nearby = "附近",
            nearbyNote = "按地图直线远近",
            categories = "分类",
            youAreHere = "您在这里",
            north = "北",
            goHere = "到这去",
            goHereLater = "路网发布后可在这里导航",
            openHours = "开放时间",
            openHoursMissing = "暂未提供，可在游客中心问询",
            home = "首页",
            back = "返回",
            noResults = "没有匹配的地点，换个拼音或首字母试试",
            results = "搜索结果",
            clear = "清空",
            done = "完成",
            touchToStart = "触摸屏幕开始导览",
            returning = "即将回到首页",
            missingLang = { "本条暂无$it" },
            position = { "在地图上位于「您在这里」的$it" },
            directions = listOf("上方", "右上方", "右侧", "右下方", "下方", "左下方", "左侧", "左上方"),
            meters = { "直线约 $it 米" },
            zoomIn = "放大",
            zoomOut = "缩小",
            locate = "回到您在这里",
            searchTitle = "搜索",
            all = "全部",
            narration = "讲解",
            play = "播放讲解",
            pause = "暂停讲解",
            speed = "播放速度",
            narrationFallback = { missing, playing -> "暂无${missing}讲解，播放$playing" },
        )
        private val EN = GuideStrings(
            guide = "Guide",
            searchHint = "Search places",
            nearby = "Nearby",
            nearbyNote = "By distance on the map",
            categories = "Categories",
            youAreHere = "You are here",
            north = "N",
            goHere = "Go here",
            goHereLater = "Directions arrive with the path network",
            openHours = "Opening hours",
            openHoursMissing = "Not provided yet. Ask at the visitor center",
            home = "Home",
            back = "Back",
            noResults = "No matching places",
            results = "Results",
            clear = "Clear",
            done = "Done",
            touchToStart = "Touch the screen to start",
            returning = "Returning to home",
            missingLang = { "No $it version yet" },
            position = { "On the map: $it of You are here" },
            directions = listOf("above", "upper right", "right", "lower right", "below", "lower left", "left", "upper left"),
            meters = { "About $it m in a straight line" },
            zoomIn = "Zoom in",
            zoomOut = "Zoom out",
            locate = "Back to You are here",
            searchTitle = "Search",
            all = "All",
            narration = "Audio guide",
            play = "Play audio guide",
            pause = "Pause audio guide",
            speed = "Playback speed",
            narrationFallback = { missing, playing -> "No $missing audio. Playing $playing" },
        )
        private val JA = GuideStrings(
            guide = "ガイド",
            searchHint = "場所を検索",
            nearby = "近くのスポット",
            nearbyNote = "地図上の直線距離順",
            categories = "カテゴリ",
            youAreHere = "現在地",
            north = "北",
            goHere = "ここへ行く",
            goHereLater = "経路データの公開後に案内できます",
            openHours = "営業時間",
            openHoursMissing = "未登録です。案内所でお尋ねください",
            home = "ホーム",
            back = "戻る",
            noResults = "該当する場所がありません",
            results = "検索結果",
            clear = "クリア",
            done = "完了",
            touchToStart = "画面にタッチして開始",
            returning = "まもなくホームに戻ります",
            missingLang = { "${it}の情報はまだありません" },
            position = { "地図上で現在地の$it" },
            directions = listOf("上", "右上", "右", "右下", "下", "左下", "左", "左上"),
            meters = { "直線で約 $it m" },
            zoomIn = "拡大",
            zoomOut = "縮小",
            locate = "現在地に戻る",
            searchTitle = "検索",
            all = "すべて",
            narration = "音声ガイド",
            play = "音声ガイドを再生",
            pause = "音声ガイドを一時停止",
            speed = "再生速度",
            narrationFallback = { missing, playing -> "${missing}の音声はありません。${playing}で再生" },
        )
        private val KO = GuideStrings(
            guide = "안내",
            searchHint = "장소 검색",
            nearby = "주변",
            nearbyNote = "지도상 직선 거리순",
            categories = "분류",
            youAreHere = "현재 위치",
            north = "북",
            goHere = "길 안내",
            goHereLater = "경로 데이터가 공개되면 안내합니다",
            openHours = "운영 시간",
            openHoursMissing = "아직 정보가 없습니다. 안내소에 문의하세요",
            home = "처음으로",
            back = "뒤로",
            noResults = "일치하는 장소가 없습니다",
            results = "검색 결과",
            clear = "지우기",
            done = "완료",
            touchToStart = "화면을 터치하여 시작",
            returning = "곧 처음 화면으로 돌아갑니다",
            missingLang = { "$it 정보가 아직 없습니다" },
            position = { "지도에서 현재 위치의 $it" },
            directions = listOf("위쪽", "오른쪽 위", "오른쪽", "오른쪽 아래", "아래쪽", "왼쪽 아래", "왼쪽", "왼쪽 위"),
            meters = { "직선 약 ${it}m" },
            zoomIn = "확대",
            zoomOut = "축소",
            locate = "현재 위치로",
            searchTitle = "검색",
            all = "전체",
            narration = "음성 안내",
            play = "음성 안내 재생",
            pause = "음성 안내 일시정지",
            speed = "재생 속도",
            narrationFallback = { missing, playing -> "$missing 음성이 없어 $playing(으)로 재생" },
        )

        fun of(lang: String): GuideStrings = when (lang.substringBefore('-')) {
            "en" -> EN
            "ja" -> JA
            "ko" -> KO
            else -> ZH
        }

        /** 语言切换按钮上的字（每种语言用它自己的写法） */
        fun switchLabel(lang: String): String = when (lang.substringBefore('-')) {
            "zh" -> if (lang == "zh-Hant") "繁" else "中"
            "en" -> "EN"
            "ja" -> "日"
            "ko" -> "한"
            else -> lang.uppercase()
        }

        /** 语种名（用于「本条暂无韩文」这类提示，按当前界面语言写） */
        fun languageName(lang: String, uiLang: String): String {
            val names = when (uiLang.substringBefore('-')) {
                "en" -> mapOf("zh" to "Chinese", "en" to "English", "ja" to "Japanese", "ko" to "Korean")
                "ja" -> mapOf("zh" to "中国語", "en" to "英語", "ja" to "日本語", "ko" to "韓国語")
                "ko" -> mapOf("zh" to "중국어", "en" to "영어", "ja" to "일본어", "ko" to "한국어")
                else -> mapOf("zh" to "中文", "en" to "英文", "ja" to "日文", "ko" to "韩文")
            }
            return names[lang.substringBefore('-')] ?: lang
        }
    }
}

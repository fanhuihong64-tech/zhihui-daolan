package com.zhijing.core.offline

import kotlinx.coroutines.flow.Flow

/** 一个内容版本（底图瓦片、点位与路网、讲解音频、视频四类资源打成的离线包）。 */
data class ContentVersion(val id: String, val publishedAtEpochMs: Long)

enum class ContentPart { BASEMAP_TILES, POIS_AND_ROUTES, AUDIO, VIDEO }

sealed interface PackageProgress {
    data object Idle : PackageProgress
    data class Downloading(val part: ContentPart, val bytesDone: Long, val bytesTotal: Long) : PackageProgress
    data object Verifying : PackageProgress
    data class Ready(val version: ContentVersion) : PackageProgress
    data class Failed(val reason: String) : PackageProgress
}

/**
 * 离线包管理（总纲：断网运行、后台下发）。
 * 规则：后台声明期望版本 → 增量下载到暂存区 → 校验签名 → 整体原子切换；断电不损坏，切换失败回退上一可用版本。
 * 底图与点位到齐即可进入主界面，音视频后台继续。实现在 M1（同步引擎）。
 */
interface OfflinePackageManager {
    /** 当前正在使用的版本；首次安装尚无内容时为 null */
    suspend fun activeVersion(): ContentVersion?

    /** 开始把内容同步到 [target]，进度从 [progress] 读 */
    suspend fun stage(target: ContentVersion)

    val progress: Flow<PackageProgress>

    /** 把已校验的暂存版本切为当前版本；返回是否切换成功 */
    suspend fun activate(version: ContentVersion): Boolean

    /** 回退到上一个可用版本 */
    suspend fun rollback(): ContentVersion?
}

package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageFile
import com.zhijing.core.generated.pkg.PackagePoiIcon
import java.io.File

/**
 * 项目自定义点位图标（pois.json 的可选 icons，后台「点位图标」上传的 SVG / PNG）。
 * 终端只读 rasterFile（PNG 位图，界面按单色剪影着墨白色）；下面任何一条不满足就当没有自定义，界面用内置图标：
 * 没有 rasterFile（打包时没能把 SVG 转成位图）、路径不在清单 files 里（没有随整包验过哈希）、本地文件不在。
 * 同一张图给几个图标位时它们指向同一个文件，不会重复读。
 */
object PoiIcons {
    private val KEY = Regex("^ic_poi_[a-z_]+$")

    fun rasterFiles(
        icons: List<PackagePoiIcon>?,
        files: List<PackageFile>,
        resolve: (String) -> File,
    ): Map<String, File> {
        if (icons.isNullOrEmpty()) return emptyMap()
        val listed = files.mapTo(HashSet()) { it.path }
        val byPath = HashMap<String, File?>()
        val out = LinkedHashMap<String, File>()
        for (icon in icons) {
            if (!KEY.matches(icon.iconKey) || icon.iconKey in out) continue
            val path = icon.rasterFile ?: continue
            if (path !in listed) continue
            val file = byPath.getOrPut(path) { resolve(path).takeIf { it.isFile } } ?: continue
            out[icon.iconKey] = file
        }
        return out
    }
}

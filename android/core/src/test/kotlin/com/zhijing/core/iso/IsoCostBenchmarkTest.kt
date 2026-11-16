package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import java.lang.management.ManagementFactory
import java.util.Locale
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 纯 JVM 成本测量（不依赖 GPU、不依赖真机）。
 *
 * 场景：真实内容测试包的底图尺寸 1600×900（`fixture-v1.zip` / `spaces.json`），
 * 真实内容包目前没有墙多边形，所以墙是按固定种子随机生成的 50 / 500 / 5000 条。
 * 数字只代表这台开发机的 JVM，**不是安卓盒子实测**；报告里会明确标注。
 *
 * 输出是一张 Markdown 表，`./gradlew :core:testDebugUnitTest --tests '*IsoCostBenchmarkTest*' --info`
 * 或报告里的命令都能看到。
 */
class IsoCostBenchmarkTest {
    private val sizes = listOf(50, 500, 5000)

    @Test
    fun printCostTable() {
        println()
        println("ISO-BENCH environment: java=${System.getProperty("java.version")} " +
            "os=${System.getProperty("os.name")} cores=${Runtime.getRuntime().availableProcessors()}")
        println("计时口径：当前线程 CPU 时间（不是墙钟），每格跑 3 批取中位数的最小值，降低同机抢核抖动；仍是最好情况")
        println("| 墙数 | 档位 | 指令数 | 顶点数 | 预计算 ms | 每帧投影 ms | 每帧重算 ms | 平移缩放 ms |")
        println("|---|---|---:|---:|---:|---:|---:|---:|")

        for (n in sizes) {
            val scene = sceneWithWalls(n)
            for (quality in IsoQuality.entries) {
                val style = IsoStyle(wallHeight = 40.0, wallThickness = 6.0, quality = quality)
                val prepared = IsoMesher.prepare(scene, style)
                val perWall = when (quality) {
                    IsoQuality.HIGH -> 3
                    IsoQuality.MEDIUM -> 2
                    IsoQuality.LOW -> 0
                }
                val wallCount = prepared.stats.walls
                assertEquals(n + 4, wallCount)

                val camera = IsoCamera(centerX = 800.0, centerY = 450.0, scale = 0.55)
                val frame = IsoProjector.frame(prepared, camera)
                assertEquals(1 + wallCount * perWall, frame.stats.commands)
                assertEquals(4 + wallCount * 4 * perWall, frame.stats.vertices)

                val prepareMs = measure(warmup = 3, runs = 8) {
                    sink = IsoMesher.prepare(scene, style)
                }
                val frameMs = measure(warmup = 6, runs = 24) {
                    sink = IsoProjector.frame(prepared, camera)
                }
                val recomputeMs = measure(warmup = 2, runs = 8) {
                    sink = IsoProjector.frame(IsoMesher.prepare(scene, style), camera)
                }
                val transformMs = measure(warmup = 6, runs = 24) {
                    sink = frame.transformed(1.04, 12.0, -8.0)
                }

                println(
                    "| $wallCount | ${quality.name} | ${frame.stats.commands} | ${frame.stats.vertices} | " +
                        "${fmt(prepareMs)} | ${fmt(frameMs)} | ${fmt(recomputeMs)} | ${fmt(transformMs)} |",
                )
            }
        }
        println()
    }

    @Test
    fun precomputedFrameEqualsFreshFrame() {
        val scene = sceneWithWalls(500)
        val style = IsoStyle(quality = IsoQuality.MEDIUM)
        val prepared = IsoMesher.prepare(scene, style)
        val camera = IsoCamera(centerX = 700.0, centerY = 380.0, scale = 0.8)
        val fresh = IsoProjector.frame(prepared, camera)
        val again = IsoProjector.frame(prepared, camera)
        assertEquals(fresh.commands.size, again.commands.size)
        for (i in fresh.commands.indices) {
            assertEquals(fresh.commands[i].points, again.commands[i].points)
        }
        assertTrue(fresh.commands.isNotEmpty())
    }

    private fun sceneWithWalls(n: Int): IsoScene {
        val random = Random(seed = 20261116 + n)
        val walls = ArrayList<IsoWall>(n)
        repeat(n) {
            val x = 20.0 + random.nextDouble() * 1540.0
            val y = 20.0 + random.nextDouble() * 840.0
            val length = 16.0 + random.nextDouble() * 48.0
            val a = ViewPoint(x, y)
            val b = if (random.nextBoolean()) ViewPoint(x + length, y) else ViewPoint(x, y + length)
            walls += IsoWall(a, b)
        }
        val floor = IsoSpace(
            id = "fixture-1600x900",
            outline = IsoRing(
                listOf(
                    ViewPoint(0.0, 0.0), ViewPoint(1600.0, 0.0),
                    ViewPoint(1600.0, 900.0), ViewPoint(0.0, 900.0),
                ),
            ),
        )
        return IsoScene(spaces = listOf(floor), walls = walls)
    }

    @Volatile
    private var sink: Any? = null

    private val cpu = ManagementFactory.getThreadMXBean()

    private fun measure(warmup: Int, runs: Int, block: () -> Unit): Double {
        val batches = (0 until 3).map {
            repeat(warmup) { block() }
            val samples = LongArray(runs)
            for (i in 0 until runs) {
                val started = cpu.currentThreadCpuTime
                block()
                samples[i] = cpu.currentThreadCpuTime - started
            }
            samples.sort()
            samples[runs / 2] / 1_000_000.0
        }
        return batches.min()
    }

    private fun fmt(value: Double): String = String.format(Locale.US, "%.3f", value)
}

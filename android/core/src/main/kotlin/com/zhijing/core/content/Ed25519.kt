package com.zhijing.core.content

import java.math.BigInteger
import java.security.MessageDigest

/**
 * Ed25519 签名校验（RFC 8032 §5.1.7），纯 Kotlin 实现。
 *
 * 为什么自己写：终端最低 Android 9（API 28），系统的 Conscrypt 在 API 33 前不提供 Ed25519；
 * 为一次「验清单签名」引入 BouncyCastle（数 MB）不划算。这里只做校验（公钥 + 签名 + 原文），
 * 不涉及私钥，常数时间不是要求；一次校验在中档主板上约几十毫秒，每次切换内容只做一次。
 * 正确性由 RFC 8032 测试向量与 Node 侧共用的 package-v1.json 向量保证（ContentFormatTest）。
 */
object Ed25519 {
    private val TWO: BigInteger = BigInteger.valueOf(2)
    private val P: BigInteger = TWO.pow(255) - BigInteger.valueOf(19)
    private val L: BigInteger = TWO.pow(252) + BigInteger("27742317777372353535851937790883648493")
    private val D: BigInteger = BigInteger.valueOf(-121665).mod(P) * inv(BigInteger.valueOf(121666)) % P
    private val SQRT_M1: BigInteger = TWO.modPow((P - BigInteger.ONE) / BigInteger.valueOf(4), P)
    private val TWO_D: BigInteger = D * TWO % P

    /** 扩展坐标 (X, Y, Z, T)，x = X/Z、y = Y/Z、x·y = T/Z */
    private class Point(val x: BigInteger, val y: BigInteger, val z: BigInteger, val t: BigInteger)

    private val G: Point = run {
        val y = BigInteger.valueOf(4) * inv(BigInteger.valueOf(5)) % P
        val x = recoverX(y, 0) ?: error("基点无效")
        Point(x, y, BigInteger.ONE, x * y % P)
    }
    private val IDENTITY = Point(BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO)

    private fun inv(x: BigInteger): BigInteger = x.modPow(P - TWO, P)

    private fun add(a: Point, b: Point): Point {
        val aa = (a.y - a.x) * (b.y - b.x) % P
        val bb = (a.y + a.x) * (b.y + b.x) % P
        val cc = a.t * TWO_D % P * b.t % P
        val dd = a.z * TWO % P * b.z % P
        val e = (bb - aa).mod(P)
        val f = (dd - cc).mod(P)
        val g = (dd + cc) % P
        val h = (bb + aa) % P
        return Point(e * f % P, g * h % P, f * g % P, e * h % P)
    }

    private fun multiply(scalar: BigInteger, point: Point): Point {
        var result = IDENTITY
        var addend = point
        var s = scalar
        while (s.signum() > 0) {
            if (s.testBit(0)) result = add(result, addend)
            addend = add(addend, addend)
            s = s.shiftRight(1)
        }
        return result
    }

    private fun equal(a: Point, b: Point): Boolean =
        (a.x * b.z - b.x * a.z).mod(P).signum() == 0 && (a.y * b.z - b.y * a.z).mod(P).signum() == 0

    private fun recoverX(y: BigInteger, sign: Int): BigInteger? {
        if (y >= P) return null
        val x2 = (y * y - BigInteger.ONE) * inv(D * y % P * y + BigInteger.ONE) % P
        val x2m = x2.mod(P)
        if (x2m.signum() == 0) return if (sign != 0) null else BigInteger.ZERO
        var x = x2m.modPow((P + BigInteger.valueOf(3)) / BigInteger.valueOf(8), P)
        if ((x * x - x2m).mod(P).signum() != 0) x = x * SQRT_M1 % P
        if ((x * x - x2m).mod(P).signum() != 0) return null
        if (x.testBit(0) != (sign == 1)) x = P - x
        return x
    }

    private fun littleEndian(bytes: ByteArray): BigInteger = BigInteger(1, bytes.reversedArray())

    private fun decompress(bytes: ByteArray): Point? {
        if (bytes.size != 32) return null
        val raw = littleEndian(bytes)
        val sign = if (raw.testBit(255)) 1 else 0
        val y = raw.clearBit(255)
        val x = recoverX(y, sign) ?: return null
        return Point(x, y, BigInteger.ONE, x * y % P)
    }

    /** 公钥 32 字节、签名 64 字节；任何格式问题都返回 false 而不是抛异常。 */
    fun verify(publicKey: ByteArray, message: ByteArray, signature: ByteArray): Boolean {
        if (publicKey.size != 32 || signature.size != 64) return false
        val a = decompress(publicKey) ?: return false
        val rBytes = signature.copyOfRange(0, 32)
        val r = decompress(rBytes) ?: return false
        val s = littleEndian(signature.copyOfRange(32, 64))
        if (s >= L) return false
        val digest = MessageDigest.getInstance("SHA-512").run {
            update(rBytes)
            update(publicKey)
            update(message)
            digest()
        }
        val h = littleEndian(digest).mod(L)
        return equal(multiply(s, G), add(r, multiply(h, a)))
    }
}

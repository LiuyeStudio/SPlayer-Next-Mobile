package com.splayer.next

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 网易云网页登录完成判定的纯逻辑单测
 */
class PlatformLoginPolicyTest {
    /** 匿名统计 cookie 不能让网易云登录提前完成 */
    @Test
    fun anonymousCookiesNeverCountAsLogin() {
        assertFalse(PlatformLoginPolicy.hasCredential("netease", "NMTID=abc; JSESSIONID=xyz"))
        assertFalse(PlatformLoginPolicy.hasCredential("netease", "NMTID=abc; MUSIC_U="))
        assertFalse(PlatformLoginPolicy.hasCredential("unknown", "MUSIC_U=token"))
    }

    /** 只有网易云音乐会话 cookie 才判定为登录完成 */
    @Test
    fun neteaseRequiresMusicSession() {
        assertFalse(PlatformLoginPolicy.hasCredential("netease", "__csrf=token"))
        assertTrue(PlatformLoginPolicy.hasCredential("netease", "NMTID=abc; MUSIC_U=token"))
    }

    /** cookie 值内含等号或引号时仍按首个等号拆出名值 */
    @Test
    fun parsesCookieValuesContainingEqualsSigns() {
        val cookies = PlatformLoginPolicy.parseCookies("MUSIC_U=\"abc=def==\"; path=/; __csrf=xyz")
        assertTrue(cookies["MUSIC_U"] == "abc=def==")
        assertTrue(cookies["__csrf"] == "xyz")
        assertTrue(PlatformLoginPolicy.hasCredential("netease", "MUSIC_U=\"abc=def==\""))
    }
}

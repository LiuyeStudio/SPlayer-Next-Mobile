package com.splayer.next

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 官方网页登录完成判定的纯逻辑单测
 */
class PlatformLoginPolicyTest {
    /** 匿名统计 cookie 不能让网易云登录提前完成 */
    @Test
    fun anonymousCookiesNeverCountAsLogin() {
        assertFalse(PlatformLoginPolicy.hasCredential("netease", "NMTID=abc; JSESSIONID=xyz"))
        assertFalse(PlatformLoginPolicy.hasCredential("qqmusic", "qqmusic_key=; uin=o0"))
        assertFalse(PlatformLoginPolicy.hasCredential("kugou", "token=abc; userid=0"))
        assertFalse(PlatformLoginPolicy.hasCredential("migu", "JSESSIONID=xyz"))
        assertFalse(PlatformLoginPolicy.hasCredential("unknown", "token=abc"))
    }

    /** 只有账号标识而缺少音乐会话密钥时不能把 QQ 音乐判为已登录 */
    @Test
    fun qqmusicRequiresNumericAccountAndSessionKey() {
        assertFalse(PlatformLoginPolicy.hasCredential("qqmusic", "uin=o12345; skey="))
        assertTrue(PlatformLoginPolicy.hasCredential("qqmusic", "uin=o12345; qm_keyst=session"))
        assertTrue(
            PlatformLoginPolicy.hasCredential("qqmusic", "wxuin=98765; p_skey=session; skey=other"),
        )
    }

    /** 各平台核心会话凭据与配套账号字段需要同时齐全 */
    @Test
    fun platformCredentialsRequireTheirCompanionFields() {
        assertTrue(PlatformLoginPolicy.hasCredential("netease", "NMTID=abc; MUSIC_U=token"))
        assertTrue(
            PlatformLoginPolicy.hasCredential("kugou", "t=session; userid=42; kugou_token=other"),
        )
        assertFalse(PlatformLoginPolicy.hasCredential("kugou", "t=session; userid=42px"))
        assertTrue(PlatformLoginPolicy.hasCredential("migu", "pacmtoken=session; JSESSIONID=x"))
        assertTrue(PlatformLoginPolicy.hasCredential("kuwo", "userid=42; websid=session"))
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
